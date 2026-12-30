import type { FinanceLedgerState } from '../shared/finance/ledger'
import type { DirectShortsResult } from '../shared/editor/shortDirection'
import type { MusicInboxSnapshot } from '../shared/musicInbox'
import type { NeuralProductionProject, NeuralProductionProjectQuery, NeuralProductionWorkspace, NeuralProductionStatusLine, NeuralProductionProposeInput, NeuralProductionConfirmInput, NeuralProductionReconcileInput, NeuralProductionPlanView } from '../shared/neural/productionActions'
import type { NeuralCheckAllResult, NeuralMissionEndInput, NeuralMissionStartInput, NeuralMissionView, NeuralUnresolvedList } from '../shared/neural/missions'
import type { NeuralCapabilityCatalog } from '../shared/neural/capabilityCatalog'
import type { PreviewCatalog, PreviewProject, PreviewEdit, PreviewReference, PreviewAutomaticConfig, PreviewReferenceRegenerateInput } from '../shared/atlasPreview/contracts'
import type { PreviewShowView } from '../shared/atlasPreview/show'
import type { ComfyBuiltInPreset } from '../shared/comfyWorkflows'
import type { PreviewAiChatSnapshot, PreviewAiSendInput, PreviewAiSendResult } from '../shared/atlasPreview/chat'
import type { NeuralChatQuery, NeuralChatSaveMemoryInput, NeuralChatSaveMemoryResult, NeuralChatSendInput, NeuralChatSendResult, NeuralChatSnapshot, NeuralCinematographyMetricsSnapshot, NeuralCinematographyPlanInput, NeuralCinematographyPlanResult, NeuralDecisionFeedbackInput, NeuralDecisionFeedbackResult, NeuralObsidianExportInput, NeuralObsidianExportResult, NeuralObsidianImportInput, NeuralObsidianImportResult, NeuralSaveCinematographyInput, NeuralVisualStudyInput, NeuralVisualStudyResult, NeuralWebResearchQuery, NeuralWebResearchRequest, NeuralWebResearchSnapshot, NeuralWebBudgetInput, NeuralWebCandidateInput, NeuralSetEnabledInput, NeuralSetContinuityInput, NeuralSetFeatureInput, NeuralVisionQuery, NeuralVisionSnapshot, NeuralVisionInspectionInput, NeuralVisionInspection, NeuralKnowledgeQuery, NeuralKnowledgeSnapshot, NeuralTransferQuery, NeuralTransferExport, NeuralTransferImport, NeuralTransferResult, NeuralGraphQuery, NeuralGraphSnapshot, NeuralSnapshot, NeuralLibraryQuery, NeuralLibraryPage, NeuralCreateMemoryInput, NeuralReviewMemoryInput, NeuralMemoryCard, NeuralContinuitySnapshot, NeuralContinuityRequest, NeuralContinuityHandoff } from '../shared/neural/contracts'
import type { NeuralActionAccessQuery, NeuralActionAccess, NeuralSetActionAccessInput, NeuralActionProject, NeuralActionProjectQuery, NeuralActionClips, NeuralProposeLockActionInput, NeuralProposeEditorPackageInput, NeuralUndoEditorActionInput, NeuralProposeEditorActionInput, NeuralConfirmLockActionInput, NeuralReconcileLockActionInput, NeuralLockActionView } from '../shared/neural/contracts'
import type { LiveDirectorAnalyzeMusicInput, LiveDirectorAssembleEditorResult,
  LiveDirectorSceneTakes,
  LiveDirectorSelectTakeResult, LiveDirectorBackgroundTask, LiveDirectorDeleteShowResult, LiveDirectorExportDualAudioInput, LiveDirectorExportDualAudioResult, LiveDirectorGenerateDirectionInput, LiveDirectorImportTrackInput, LiveDirectorImportTrackResult, LiveDirectorNeuralPanelSnapshot, LiveDirectorPrepareInstrumentalInput, LiveDirectorPrepareLipSyncInput, LiveDirectorPrepareLipSyncResult, LiveDirectorProjectPlan, LiveDirectorProposeConceptsInput, LiveDirectorRefineSceneInput, LiveDirectorReviewNeuralRuleInput, LiveDirectorSaveNeuralRuleInput, LiveDirectorSendToFlowInput, LiveDirectorSendToFlowResult, LiveDirectorSyncFlowResult, LiveDirectorWorkspaceSnapshot } from '../shared/liveDirector/contracts'
import type { ModelSyncPlan, ModelSyncStatus, ModelSyncVolume } from '../shared/comfyModelSync'
import type { FlowMusicPlan, FlowMusicRequest, FlowMusicSnapshot } from '../shared/flowMusic'
import type { FlowProjectDownloadOptions, FlowProjectDownloadRequest, FlowProjectDownloadResult, FlowQueuedDownloadRequest, FlowDownloadTask, FlowDownloadEnqueueResult } from '../shared/flowAssetDownload'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { IdeaItem, IdeaKind } from '../shared/ideas'
import type { InternalProcessSnapshot } from '../shared/processSupervisor'
import type {
  AdjustScriptRequest,
  AppSettings,
  CodexAccountInfo,
  CodexLoginStartResult,
  CodexStatus,
  AnalyzeTitleRequest,
  AnalyzeTitleResult,
  AnalyzeQuickPromptRequest,
  AnalyzeQuickPromptResult,
  AntigravityLoginStartResult,
  AntigravityStatus,
  ClaudeIntegrationMode,
  ClaudeLoginStartResult,
  ClaudeProviderStatus,
  Channel,
  ChannelPrompt,
  SelectFolderOptions,
  SelectedTextDocument,
  ChannelVideo,
  ChannelVideoWriteInput,
  DiscoveredSkill,
  GenerateScriptRequest,
  GenerationProgressEvent,
  GenerationResult,
  Niche,
  Project,
  ProjectPatch,
  ProjectType,
  ProjectRemovalItem,
  RemoveProjectOptions,
  ScriptRecord,
  ScriptVersion,
  SkillRescanResult,
  SkillValidationResult,
  AtlasTask,
  TaskStatus,
  TaskWriteInput,
  VideoListFilters,
} from '../shared/types'
import type {
  AutoCutPreset,
  MusicCaptionLanguage,
  MusicCaptionModel,
  MusicCutMode,
  MusicSegment,
  MusicTrack,
} from '../shared/musicAnalysis'
import type { MusicCaptionJob, MusicCaptionStateEvent } from '../shared/musicCaptionGeneration'
import type { MusicAdviseRequest, MusicAdviseResult } from '../shared/audio/audioCutAdvisor'
import type { MusicAiCutRequest, MusicAiCutResult } from '../shared/audio/aiCutPlan'
import type {
  MusicAnalysisConfig,
  MusicEnvironmentDiagnostics,
  MusicIntelligenceProgressEvent,
  MusicIntelligenceReport,
  MusicSegmentSubtype,
  MusicSegmentType,
} from '../shared/musicIntelligence/types'
import type {
  AiStudioDestinationFolderValidation,
  AiStudioIpcAsyncJobUpdatedEvent,
  AiStudioIpcCreateRunInput,
  AiStudioIpcHubData,
  AiStudioIpcProvidersHealth,
  AiStudioIpcRunUpdatedEvent,
  AiStudioIpcWorkspaceSnapshot,
  AiStudioPerformanceBatchPlan,
} from '../shared/aiStudio/ipcTypes'
import type { AudioExportFormat, Mp3Bitrate } from '../shared/audio/audioExport'
import type {
  ShortsAnalyzeInput,
  ShortsClipPatch,
  ShortsCopyFields,
  ShortsJob,
  ShortsProgressEvent,
  ShortsPublicationDraft,
  ShortsPublicationInput,
} from '../shared/shorts'
import type { ShortsAnalysisPlan } from '../shared/shorts/analysisPlan'
import type { ShortsProjectListFilters } from '../shared/shortsProject'
import type { ShortsImportResult } from '../shared/shortsProjectIdentity'
import type {
  CustomPrompt,
  CustomPromptTab,
  SharedPromptCatalogSnapshot,
} from '../shared/quickPrompts/types'
import type {
  ChatAgentId,
  ChatAgentStatusSnapshot,
  ChatAttachment,
  ChatConversation,
  ChatConversationDetail,
  ChatProgressEvent,
  ChatSendMessageRequest,
  ChatSendMessageResult,
} from '../shared/chat/types'
import type { AppUpdateStatus } from '../shared/updates'
import { IPC } from '../shared/types'
import type {
  AtlasAuthInput,
  AtlasSession,
  TeamChatCreateGroupInput,
  TeamChatMember,
  TeamChatMessage,
  TeamChatPeer,
  TeamChatRoom,
  TeamChatSendInput,
  TeamChatTyping,
} from '../shared/account'
import type {
  LipSyncDirectionDoc,
  LipSyncFolderScan,
  LipSyncRef,
  LipSyncRefCreateInput,
  LipSyncRefListFilters,
  LipSyncRefUpdateInput,
  LipSyncSceneImagesSnapshot,
  LipSyncSubject,
} from '../shared/lipSyncRefs'
import type {
  ComfyBatchView,
  ComfyConfig,
  ComfyConfigPatch,
  ComfyConnectionInfo,
  ComfyCredentialsValidationReport,
  ComfyDiscoverResult,
  ComfyStartResult,
} from '../shared/comfy'
import type {
  RunpodInfraStatus,
  RunpodPodLifecycleState,
  RunpodStartPodRequest,
  RunpodStartPreview,
  RunpodStopPodRequest,
  RunpodStopPodResult,
} from '../shared/runpod'
import type { LtxPresetRuntimeId } from '../shared/aiStudio/ltx23Provisioning'
import type {
  RunpodGpuSelectionLiveState,
  RunpodSelectionPlan,
  RunpodSelectionStrategy,
} from '../shared/runpodGpuSelection'
import type {
  ComfyConnectConfirmRequest,
  ComfyConnectConfirmResult,
  ComfyConnectPrepareResult,
  ComfyConnectRefreshResult,
} from '../shared/comfyConnect'
import type { LipsyncControlledTestPlan } from '../shared/lipsyncControlledTest'
import type { ComfyGpuRecoveryConfirmRequest } from '../shared/comfyGpuRecovery'
import type { GpuRecoveryValidationBundle } from '../shared/gpuRecoveryValidation'
import type { LtxEnvironmentPlan, LtxEnvironmentPrepStatus } from '../shared/ltxEnvironment'
import type { ExportLtxWorkflowResult, LtxPhase4ValidationStatus } from '../shared/ltxPhase4'
import type {
  FlowBridgeCommand,
  FlowBridgeStatus,
  FlowDownloadIngestResult,
  FlowProjectSnapshot,
  FlowSceneStatus,
} from '../shared/flowStudio'
import type {
  FlowBatchImportEntry,
  FlowSceneSurface,
  FlowImageApprovalStatus,
  FlowImageRefType,
  FlowPilotCreditsSummary,
  FlowPilotDoctorReport,
  FlowPilotLoginResult,
  FlowPilotMediaItem,
  FlowPilotProjectSummary,
  FlowPilotSelftestReport,
  FlowPilotStartResult,
  FlowProjectCardSummary,
  FlowProjectImageItem,
  FlowProviderCapabilities,
  FlowProviderConfigSummary,
  FlowProviderId,
  FlowRefScopeOverride,
  FlowVideoApprovalPolicy,
  FlowVideoBatch,
  FlowVideoBatchFlowProjectMode,
  FlowVideoBatchMode,
  FlowVideoBatchWaitPolicy,
  FlowVideoGenerationSettings,
  FlowVideoScene,
  FlowVideoSceneMode,
  FlowVideoWorkspaceSnapshot,
} from '../shared/flowVideo'
import type { LtxControlledValidationPlan } from '../shared/ltxControlledValidation'
import type { LtxAutoDetectResult } from '../shared/ltxAutoDetect'
import type { LtxDetectionBootResult } from '../shared/ltxDetectionSnapshot'
import type {
  AiClipAccessState,
  AiClipUnlockResult,
  OwnerStationAccessState,
  WorkspaceCapabilities,
} from '../shared/workspaceCapabilities'
import type { AgentModelSnapshot, AgentModelsBundle, AgentProviderId } from '../shared/agents/types'
import type {
  EditorAiDirectorRequest,
  EditorAiDirectorResult,
  EditorUpgradeFramesResult,
} from '../shared/editor/aiDirector'
import type {
  EditorAspect,
  EditorAsset,
  EditorAssetOrigin,
  EditorAudioAlignResult,
  EditorExportClipsRequest,
  EditorExportClipsResult,
  EditorExportProgress,
  EditorExportRequest,
  EditorLipsyncGroup,
  EditorTimeline,
  EditorDirectShortsRequest,
  EditorMakeShortRequest,
  EditorMakeShortResult,
  EditorProject,
  EditorProjectChangedEvent,
  EditorProjectPatch,
  EditorWaveform,
} from '../shared/editor/types'

type EditorImportResult = { assets: EditorAsset[]; errors: string[] }

const api = {
  projects: {
    productionGet: (id: string, syncNamedArtworks = false) => ipcRenderer.invoke(IPC.projects.productionGet, id, syncNamedArtworks) as Promise<import('../shared/productionCenter').ProductionCenterSnapshot>,
    productionMutate: (id: string, action: import('../shared/productionCenter').ProductionCenterAction) =>
      ipcRenderer.invoke(IPC.projects.productionMutate, id, action) as Promise<import('../shared/productionCenter').ProductionCenterSnapshot>,
    productionImportArt: (id: string, kind: import('../shared/productionCenter').ProductionArtworkKind, paths: string[]) =>
      ipcRenderer.invoke(IPC.projects.productionImportArt, id, kind, paths) as Promise<import('../shared/productionCenter').ProductionCenterSnapshot>,
    releaseGet: (id: string) => ipcRenderer.invoke(IPC.projects.releaseGet, id) as Promise<import('../shared/releasePackage').ReleaseView>,
    releaseTexts: (id: string, request?: import('../shared/releasePackage').ReleaseTextsRequest) => ipcRenderer.invoke(IPC.projects.releaseTexts, id, request) as Promise<import('../shared/releasePackage').ReleaseView>,
    releaseSelectTitle: (id: string, title: string) => ipcRenderer.invoke(IPC.projects.releaseSelectTitle, id, title) as Promise<import('../shared/releasePackage').ReleaseView>,
    releaseGenres: (id: string, genres: string[]) => ipcRenderer.invoke(IPC.projects.releaseGenres, id, genres) as Promise<import('../shared/releasePackage').ReleaseView>,
    releaseReferences: (id: string, paths: string[]) => ipcRenderer.invoke(IPC.projects.releaseReferences, id, paths) as Promise<import('../shared/releasePackage').ReleaseView>,
    releaseArt: (id: string, request: import('../shared/releasePackage').ReleaseArtRequest) => ipcRenderer.invoke(IPC.projects.releaseArt, id, request) as Promise<import('../shared/releasePackage').ReleaseView>,
    releaseUseArt: (id: string, artId: string) => ipcRenderer.invoke(IPC.projects.releaseUseArt, id, artId) as Promise<import('../shared/releasePackage').ReleaseUseResult>,
    releaseNotifications: () => ipcRenderer.invoke(IPC.projects.releaseNotifications) as Promise<import('../shared/notifications').ReleaseNotificationRecord[]>,
    onReleaseNotification: (callback: (record: import('../shared/notifications').ReleaseNotificationRecord) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, record: import('../shared/notifications').ReleaseNotificationRecord) => callback(record)
      ipcRenderer.on(IPC.projects.releaseNotification, listener)
      return () => {
        ipcRenderer.removeListener(IPC.projects.releaseNotification, listener)
      }
    },
    productionCreateFlow: (id: string) => ipcRenderer.invoke(IPC.projects.productionCreateFlow, id) as Promise<import('../shared/productionCenter').ProductionCenterSnapshot>,
    list: (filters?: {
      projectType?: ProjectType
      query?: string
      workspace?: 'music' | 'flow' | 'all'
    }) => ipcRenderer.invoke(IPC.projects.list, filters) as Promise<Project[]>,
    catalogCovers: (ids: string[]) => ipcRenderer.invoke(IPC.projects.catalogCovers, ids) as Promise<import('../shared/projectCatalogCover').ProjectCatalogCovers>,
    catalogActivity: () => ipcRenderer.invoke(IPC.projects.catalogActivity) as Promise<import('../shared/projectCatalogActivity').ProjectCatalogActivities>,
    clipStates: () => ipcRenderer.invoke(IPC.projects.clipStates) as Promise<import('../shared/projectClipState').ClipStates>,
    get: (id: string) => ipcRenderer.invoke(IPC.projects.get, id) as Promise<Project | null>,
    create: (input: {
      name: string
      description?: string
      projectType: ProjectType
      channelId?: string | null
      projectFolderPath?: string | null
      workspace?: 'music' | 'flow'
    }) => ipcRenderer.invoke(IPC.projects.create, input) as Promise<Project>,
    update: (id: string, patch: ProjectPatch) =>
      ipcRenderer.invoke(IPC.projects.update, id, patch) as Promise<Project | null>,
    remove: (id: string, options?: RemoveProjectOptions) =>
      ipcRenderer.invoke(IPC.projects.remove, id, options) as Promise<boolean>,
    removalItems: (id: string) =>
      ipcRenderer.invoke(IPC.projects.removalItems, id) as Promise<ProjectRemovalItem[]>,
    /** Cria a pasta física do projeto na raiz configurada. */
    createFolder: (id: string) =>
      ipcRenderer.invoke(IPC.projects.createFolder, id) as Promise<Project | null>,
    /** Abre o seletor nativo de diretórios e vincula a pasta escolhida. */
    linkFolder: (id: string) =>
      ipcRenderer.invoke(IPC.projects.linkFolder, id) as Promise<Project | null>,
    /** Abre a pasta vinculada no Explorer. */
    openFolder: (id: string) =>
      ipcRenderer.invoke(IPC.projects.openFolder, id) as Promise<boolean>,
  },
  channels: {
    list: (filters?: { query?: string; channelType?: ProjectType }) =>
      ipcRenderer.invoke(IPC.channels.list, filters) as Promise<Channel[]>,
    get: (id: string) => ipcRenderer.invoke(IPC.channels.get, id) as Promise<Channel | null>,
    create: (
      input: Omit<Channel, 'id' | 'createdAt' | 'updatedAt' | 'avatarDataUrl' | 'videoCount' | 'nicheName'>,
    ) => ipcRenderer.invoke(IPC.channels.create, input) as Promise<Channel>,
    update: (
      id: string,
      patch: Partial<Omit<Channel, 'id' | 'createdAt' | 'avatarDataUrl' | 'videoCount' | 'nicheName'>>,
    ) => ipcRenderer.invoke(IPC.channels.update, id, patch) as Promise<Channel | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.channels.remove, id) as Promise<boolean>,
    linksGet: (channelId: string) => ipcRenderer.invoke(IPC.channels.linksGet, channelId) as Promise<import('../shared/releasePackage').ChannelLink[]>,
    linksSave: (channelId: string, links: import('../shared/releasePackage').ChannelLink[]) =>
      ipcRenderer.invoke(IPC.channels.linksSave, channelId, links) as Promise<import('../shared/releasePackage').ChannelLink[]>,
    setAvatar: (channelId: string, sourcePath: string) =>
      ipcRenderer.invoke(IPC.channels.setAvatar, channelId, sourcePath) as Promise<Channel | null>,
  },
  tasks: {
    list: () => ipcRenderer.invoke(IPC.tasks.list) as Promise<AtlasTask[]>,
    get: (id: string) => ipcRenderer.invoke(IPC.tasks.get, id) as Promise<AtlasTask | null>,
    create: (input: TaskWriteInput) =>
      ipcRenderer.invoke(IPC.tasks.create, input) as Promise<AtlasTask>,
    update: (id: string, patch: Partial<TaskWriteInput>) =>
      ipcRenderer.invoke(IPC.tasks.update, id, patch) as Promise<AtlasTask | null>,
    setStatus: (id: string, status: TaskStatus) =>
      ipcRenderer.invoke(IPC.tasks.setStatus, id, status) as Promise<AtlasTask | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.tasks.remove, id) as Promise<boolean>,
    pendingCount: () => ipcRenderer.invoke(IPC.tasks.pendingCount) as Promise<number>,
  },
  videos: {
    list: (filters?: VideoListFilters) =>
      ipcRenderer.invoke(IPC.videos.list, filters) as Promise<ChannelVideo[]>,
    count: (filters?: VideoListFilters) =>
      ipcRenderer.invoke(IPC.videos.count, filters) as Promise<number>,
    get: (id: string) => ipcRenderer.invoke(IPC.videos.get, id) as Promise<ChannelVideo | null>,
    create: (input: ChannelVideoWriteInput) =>
      ipcRenderer.invoke(IPC.videos.create, input) as Promise<ChannelVideo>,
    update: (
      id: string,
      patch: Partial<
        Omit<ChannelVideo, 'id' | 'channelId' | 'createdAt' | 'thumbnailDataUrl' | 'folderExists' | 'projectName'>
      >,
    ) => ipcRenderer.invoke(IPC.videos.update, id, patch) as Promise<ChannelVideo | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.videos.remove, id) as Promise<boolean>,
    setThumbnail: (videoId: string, sourcePath: string) =>
      ipcRenderer.invoke(IPC.videos.setThumbnail, videoId, sourcePath) as Promise<ChannelVideo | null>,
    analyzeTitle: (request: AnalyzeTitleRequest) =>
      ipcRenderer.invoke(IPC.videos.analyzeTitle, request) as Promise<AnalyzeTitleResult>,
  },
  prompts: {
    list: (filters?: { channelId?: string; query?: string }) =>
      ipcRenderer.invoke(IPC.prompts.list, filters) as Promise<ChannelPrompt[]>,
    get: (id: string) => ipcRenderer.invoke(IPC.prompts.get, id) as Promise<ChannelPrompt | null>,
    create: (input: { channelId: string; title: string; content: string }) =>
      ipcRenderer.invoke(IPC.prompts.create, input) as Promise<ChannelPrompt>,
    update: (
      id: string,
      patch: Partial<Omit<ChannelPrompt, 'id' | 'createdAt' | 'channelName'>>,
    ) => ipcRenderer.invoke(IPC.prompts.update, id, patch) as Promise<ChannelPrompt | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.prompts.remove, id) as Promise<boolean>,
  },
  quickPrompts: {
    list: (filters?: { projectId?: string | null; query?: string }) =>
      ipcRenderer.invoke(IPC.quickPrompts.list, filters) as Promise<CustomPrompt[]>,
    create: (input: {
      name: string
      category?: string
      text: string
      tabId?: string | null
      projectId?: string | null
    }) => ipcRenderer.invoke(IPC.quickPrompts.create, input) as Promise<CustomPrompt>,
    update: (id: string, patch: Partial<Omit<CustomPrompt, 'id' | 'createdAt' | 'updatedAt'>>) =>
      ipcRenderer.invoke(IPC.quickPrompts.update, id, patch) as Promise<CustomPrompt | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.quickPrompts.remove, id) as Promise<boolean>,
    listFavorites: () =>
      ipcRenderer.invoke(IPC.quickPrompts.listFavorites) as Promise<string[]>,
    setFavorite: (itemId: string, favorite: boolean) =>
      ipcRenderer.invoke(IPC.quickPrompts.setFavorite, itemId, favorite) as Promise<string[]>,
    listTabs: () => ipcRenderer.invoke(IPC.quickPrompts.listTabs) as Promise<CustomPromptTab[]>,
    createTab: (input: { name: string }) =>
      ipcRenderer.invoke(IPC.quickPrompts.createTab, input) as Promise<CustomPromptTab>,
    updateTab: (id: string, patch: { name?: string; sortOrder?: number }) =>
      ipcRenderer.invoke(IPC.quickPrompts.updateTab, id, patch) as Promise<CustomPromptTab | null>,
    removeTab: (id: string) =>
      ipcRenderer.invoke(IPC.quickPrompts.removeTab, id) as Promise<boolean>,
    listShared: () =>
      ipcRenderer.invoke(IPC.quickPrompts.listShared) as Promise<SharedPromptCatalogSnapshot>,
    setPublic: (id: string, isPublic: boolean) =>
      ipcRenderer.invoke(IPC.quickPrompts.setPublic, id, isPublic) as Promise<CustomPrompt>,
    copyShared: (sharedId: string, input?: { tabId?: string | null }) =>
      ipcRenderer.invoke(IPC.quickPrompts.copyShared, sharedId, input) as Promise<CustomPrompt>,
  },
  antigravity: {
    status: () => ipcRenderer.invoke(IPC.antigravity.status) as Promise<AntigravityStatus>,
    healthCheck: () => ipcRenderer.invoke(IPC.antigravity.healthCheck) as Promise<AntigravityStatus>,
    loginStart: () =>
      ipcRenderer.invoke(IPC.antigravity.loginStart) as Promise<AntigravityLoginStartResult>,
    loginCancel: () => ipcRenderer.invoke(IPC.antigravity.loginCancel) as Promise<void>,
    loginConfirm: () =>
      ipcRenderer.invoke(IPC.antigravity.loginConfirm) as Promise<AntigravityStatus>,
    logout: () => ipcRenderer.invoke(IPC.antigravity.logout) as Promise<AntigravityStatus>,
    analyzeQuickPrompt: (request: AnalyzeQuickPromptRequest) =>
      ipcRenderer.invoke(IPC.antigravity.analyzeQuickPrompt, request) as Promise<AnalyzeQuickPromptResult>,
    onAuthStateChanged: (callback: (status: AntigravityStatus) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: AntigravityStatus) => callback(data)
      ipcRenderer.on(IPC.antigravity.authStateChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.antigravity.authStateChanged, listener)
      }
    },
  },
  claude: {
    status: () => ipcRenderer.invoke(IPC.claude.status) as Promise<ClaudeProviderStatus>,
    healthCheck: () => ipcRenderer.invoke(IPC.claude.healthCheck) as Promise<ClaudeProviderStatus>,
    loginStart: () =>
      ipcRenderer.invoke(IPC.claude.loginStart) as Promise<ClaudeLoginStartResult>,
    loginCancel: () => ipcRenderer.invoke(IPC.claude.loginCancel) as Promise<void>,
    logout: () => ipcRenderer.invoke(IPC.claude.logout) as Promise<ClaudeProviderStatus>,
    saveApiKey: (apiKey: string) =>
      ipcRenderer.invoke(IPC.claude.saveApiKey, apiKey) as Promise<ClaudeProviderStatus>,
    clearApiKey: () => ipcRenderer.invoke(IPC.claude.clearApiKey) as Promise<ClaudeProviderStatus>,
    setIntegrationMode: (mode: ClaudeIntegrationMode) =>
      ipcRenderer.invoke(IPC.claude.setIntegrationMode, mode) as Promise<ClaudeProviderStatus>,
    onAuthStateChanged: (callback: (status: ClaudeProviderStatus) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: ClaudeProviderStatus) => callback(data)
      ipcRenderer.on(IPC.claude.authStateChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.claude.authStateChanged, listener)
      }
    },
  },
  musicInbox: {
    snapshot: () => ipcRenderer.invoke(IPC.musicInbox.snapshot) as Promise<MusicInboxSnapshot>,
    markDone: (id: string) => ipcRenderer.invoke(IPC.musicInbox.markDone, id) as Promise<MusicInboxSnapshot>,
    dismiss: (id: string) => ipcRenderer.invoke(IPC.musicInbox.dismiss, id) as Promise<MusicInboxSnapshot>,
    openFolder: (channelId: string) => ipcRenderer.invoke(IPC.musicInbox.openFolder, channelId) as Promise<boolean>,
    onChanged: (listener: () => void) => {
      const handler = () => listener()
      ipcRenderer.on(IPC.musicInbox.changed, handler)
      return () => {
        ipcRenderer.removeListener(IPC.musicInbox.changed, handler)
      }
    },
  },
  music: {
    list: (filters?: { projectId?: string; channelId?: string }) =>
      ipcRenderer.invoke(IPC.music.list, filters) as Promise<MusicTrack[]>,
    get: (id: string) => ipcRenderer.invoke(IPC.music.get, id) as Promise<MusicTrack | null>,
    import: (projectId?: string | null, channelId?: string | null) =>
      ipcRenderer.invoke(IPC.music.import, projectId, channelId) as Promise<MusicTrack | null>,
    update: (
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
    ) => ipcRenderer.invoke(IPC.music.update, id, patch) as Promise<MusicTrack | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.music.remove, id) as Promise<boolean>,
    preview: (id: string) => ipcRenderer.invoke(IPC.music.preview, id) as Promise<Uint8Array>,
    previewUrl: (id: string) => ipcRenderer.invoke(IPC.music.previewUrl, id) as Promise<string>,
    export: (payload: {
      id: string
      start: number
      end: number
      filename?: string
      format?: AudioExportFormat
      bitrate?: Mp3Bitrate
      directory?: string
    }) => ipcRenderer.invoke(IPC.music.export, payload) as Promise<string | null>,
    exportAll: (payload: {
      id: string
      format?: AudioExportFormat
      bitrate?: Mp3Bitrate
      directory?: string
      cuts?: Array<{ start: number; end: number; label: string }>
    }) => ipcRenderer.invoke(IPC.music.exportAll, payload) as Promise<string[] | null>,
    chooseExportFolder: () => ipcRenderer.invoke(IPC.music.chooseExportFolder) as Promise<string | null>,
    adviseCuts: (request: MusicAdviseRequest) =>
      ipcRenderer.invoke(IPC.music.adviseCuts, request) as Promise<MusicAdviseResult>,
    aiAutoCut: (request: MusicAiCutRequest) =>
      ipcRenderer.invoke(IPC.music.aiAutoCut, request) as Promise<MusicAiCutResult>,
    analyzeIntelligence: (payload: {
      trackId: string
      config?: Partial<MusicAnalysisConfig>
      optimizeOnly?: boolean
      forceRefreshInterpretation?: boolean
      applyToTimeline?: boolean
      provider?: import('../shared/ai/providers').AtlasAiProviderId | null
    }) => ipcRenderer.invoke(IPC.music.analyzeIntelligence, payload) as Promise<MusicIntelligenceReport>,
    cancelIntelligence: (trackId: string) =>
      ipcRenderer.invoke(IPC.music.cancelIntelligence, trackId) as Promise<boolean>,
    getIntelligenceReport: (trackId: string) =>
      ipcRenderer.invoke(IPC.music.getIntelligenceReport, trackId) as Promise<MusicIntelligenceReport | null>,
    getIntelligenceHistory: (trackId: string) =>
      ipcRenderer.invoke(IPC.music.getIntelligenceHistory, trackId) as Promise<MusicIntelligenceReport[]>,
    restoreIntelligenceReport: (trackId: string) =>
      ipcRenderer.invoke(IPC.music.restoreIntelligenceReport, trackId) as Promise<MusicIntelligenceReport | null>,
    mutateIntelligenceReport: (payload: {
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
    }) => ipcRenderer.invoke(IPC.music.mutateIntelligenceReport, payload) as Promise<MusicIntelligenceReport>,
    environmentDiagnostics: (forceRefresh?: boolean) =>
      ipcRenderer.invoke(IPC.music.environmentDiagnostics, forceRefresh) as Promise<MusicEnvironmentDiagnostics>,
    onIntelligenceProgress: (callback: (event: MusicIntelligenceProgressEvent) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: MusicIntelligenceProgressEvent) => callback(data)
      ipcRenderer.on(IPC.music.intelligenceProgress, listener)
      return () => {
        ipcRenderer.removeListener(IPC.music.intelligenceProgress, listener)
      }
    },
    transcribe: (id: string, language?: MusicCaptionLanguage, model?: MusicCaptionModel) =>
      ipcRenderer.invoke(IPC.music.transcribe, id, language, model) as Promise<MusicTrack | null>,
    activeTranscriptions: () =>
      ipcRenderer.invoke(IPC.music.activeTranscriptions) as Promise<MusicCaptionJob[]>,
    onTranscribeChanged: (callback: (event: MusicCaptionStateEvent) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: MusicCaptionStateEvent) => callback(data)
      ipcRenderer.on(IPC.music.transcribeChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.music.transcribeChanged, listener)
      }
    },
    exportSrt: (id: string) => ipcRenderer.invoke(IPC.music.exportSrt, id) as Promise<string | null>,
    importSrt: (id: string) => ipcRenderer.invoke(IPC.music.importSrt, id) as Promise<MusicTrack | null>,
    exportCutsToLipSync: (payload: {
      trackId: string
      cuts?: Array<{
        id?: string
        start: number
        end: number
        label: string
        kind?: 'canto' | 'fala' | 'banda' | 'incerto'
        subtype?: string
        requiresReview?: boolean
        lipSyncEligible?: boolean
        lipSyncTarget?: string | null
        startSample?: number
        endSample?: number
      }>
      format?: AudioExportFormat
      bitrate?: Mp3Bitrate
      subject?: 'singer' | 'band'
      includeUnreviewed?: boolean
    }) =>
      ipcRenderer.invoke(IPC.music.exportCutsToLipSync, payload) as Promise<{
        folder: string
        files: string[]
        refs: Array<{ id: string; label: string }>
        routedVocalCount: number
        routedBandOrChoirCount: number
        skippedReviewSegments: Array<{ index: number; label: string; reason: string }>
      } | null>,
    saveCover: (payload: { bytes: Uint8Array; defaultName?: string; sourcePath?: string | null }) =>
      ipcRenderer.invoke(IPC.music.saveCover, payload) as Promise<string | null>,
  },
  shorts: {
    list: (filters?: ShortsProjectListFilters) =>
      ipcRenderer.invoke(IPC.shorts.list, filters) as Promise<ShortsJob[]>,
    get: (id: string) => ipcRenderer.invoke(IPC.shorts.get, id) as Promise<ShortsJob | null>,
    import: (projectId?: string | null) =>
      ipcRenderer.invoke(IPC.shorts.import, projectId) as Promise<ShortsImportResult | null>,
    createFromSourceVideo: (input: { sourcePath: string; projectId?: string | null; forceNew?: boolean }) =>
      ipcRenderer.invoke(IPC.shorts.createFromSourceVideo, input) as Promise<ShortsImportResult>,
    analyze: (request: ShortsAnalyzeInput) =>
      ipcRenderer.invoke(IPC.shorts.analyze, request) as Promise<ShortsJob>,
    getAnalysisPlan: () => ipcRenderer.invoke(IPC.shorts.getAnalysisPlan) as Promise<ShortsAnalysisPlan>,
    updateClip: (jobId: string, clipId: string, patch: ShortsClipPatch) =>
      ipcRenderer.invoke(IPC.shorts.updateClip, jobId, clipId, patch) as Promise<ShortsJob | null>,
    removeClip: (jobId: string, clipId: string) =>
      ipcRenderer.invoke(IPC.shorts.removeClip, jobId, clipId) as Promise<ShortsJob | null>,
    publicationDraft: (jobId: string, clipId: string) =>
      ipcRenderer.invoke(IPC.shorts.publicationDraft, jobId, clipId) as Promise<ShortsPublicationDraft>,
    schedulePublication: (input: ShortsPublicationInput) =>
      ipcRenderer.invoke(IPC.shorts.schedulePublication, input) as Promise<ChannelVideo>,
    regenerateCopy: (payload: { jobId: string; clipId: string; fields?: ShortsCopyFields; channelId?: string; provider?: import('../shared/ai/providers').AtlasAiProviderId | null }) =>
      ipcRenderer.invoke(IPC.shorts.regenerateCopy, payload) as Promise<ShortsJob>,
    updateSettings: (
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
    ) => ipcRenderer.invoke(IPC.shorts.updateSettings, jobId, patch) as Promise<ShortsJob | null>,
    setLogo: (jobId: string, sourcePath: string) =>
      ipcRenderer.invoke(IPC.shorts.setLogo, jobId, sourcePath) as Promise<ShortsJob | null>,
    clearLogo: (jobId: string) =>
      ipcRenderer.invoke(IPC.shorts.clearLogo, jobId) as Promise<ShortsJob | null>,
    export: (payload: { jobId: string; clipId: string }) =>
      ipcRenderer.invoke(IPC.shorts.export, payload) as Promise<string | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.shorts.remove, id) as Promise<boolean>,
    mediaUrl: (jobId: string) => ipcRenderer.invoke(IPC.shorts.mediaUrl, jobId) as Promise<string>,
    thumbnailUrl: (jobId: string) =>
      ipcRenderer.invoke(IPC.shorts.thumbnailUrl, jobId) as Promise<string | null>,
    relink: (jobId: string) => ipcRenderer.invoke(IPC.shorts.relink, jobId) as Promise<ShortsJob | null>,
    openExportsFolder: (jobId: string, clipId?: string) =>
      ipcRenderer.invoke(IPC.shorts.openExportsFolder, jobId, clipId) as Promise<boolean>,
    onProgress: (callback: (event: ShortsProgressEvent) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: ShortsProgressEvent) => callback(data)
      ipcRenderer.on(IPC.shorts.progress, listener)
      return () => {
        ipcRenderer.removeListener(IPC.shorts.progress, listener)
      }
    },
  },
  finance: {
    get: () => ipcRenderer.invoke(IPC.finance.get) as Promise<FinanceLedgerState | null>,
    save: (ledger: FinanceLedgerState) => ipcRenderer.invoke(IPC.finance.save, ledger) as Promise<FinanceLedgerState>,
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settings.get) as Promise<AppSettings>,
    update: (patch: Partial<AppSettings>) =>
      ipcRenderer.invoke(IPC.settings.update, patch) as Promise<AppSettings>,
    setProfilePhoto: (sourcePath: string) =>
      ipcRenderer.invoke(IPC.settings.setProfilePhoto, sourcePath) as Promise<AppSettings>,
    clearProfilePhoto: () =>
      ipcRenderer.invoke(IPC.settings.clearProfilePhoto) as Promise<AppSettings>,
  },
  workspace: {
    capabilities: () =>
      ipcRenderer.invoke(IPC.workspace.capabilities) as Promise<WorkspaceCapabilities>,
    getAiClipAccess: () =>
      ipcRenderer.invoke(IPC.workspace.getAiClipAccess) as Promise<AiClipAccessState>,
    getOwnerStationAccess: () =>
      ipcRenderer.invoke(IPC.workspace.getOwnerStationAccess) as Promise<OwnerStationAccessState>,
    unlockAiClip: (password: string) =>
      ipcRenderer.invoke(IPC.workspace.unlockAiClip, password) as Promise<AiClipUnlockResult>,
    lockAiClip: () =>
      ipcRenderer.invoke(IPC.workspace.lockAiClip) as Promise<AiClipAccessState>,
    onAiClipAccessChanged: (callback: (state: AiClipAccessState) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: AiClipAccessState) => callback(data)
      ipcRenderer.on(IPC.workspace.aiClipAccessChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.workspace.aiClipAccessChanged, listener)
      }
    },
  },
  account: {
    getSession: () => ipcRenderer.invoke(IPC.account.getSession) as Promise<AtlasSession>,
    signIn: (input: AtlasAuthInput) =>
      ipcRenderer.invoke(IPC.account.signIn, input) as Promise<AtlasSession>,
    signUp: (input: AtlasAuthInput) =>
      ipcRenderer.invoke(IPC.account.signUp, input) as Promise<AtlasSession>,
    signOut: () => ipcRenderer.invoke(IPC.account.signOut) as Promise<AtlasSession>,
    updateProfile: (name: string) =>
      ipcRenderer.invoke(IPC.account.updateProfile, name) as Promise<AtlasSession>,
    onChanged: (callback: (session: AtlasSession) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: AtlasSession) => callback(data)
      ipcRenderer.on(IPC.account.changed, listener)
      return () => {
        ipcRenderer.removeListener(IPC.account.changed, listener)
      }
    },
  },
  neural: {
    getActionAccess: (input: NeuralActionAccessQuery) => ipcRenderer.invoke(IPC.neural.getActionAccess, input) as Promise<NeuralActionAccess>,
    setActionAccess: (input: NeuralSetActionAccessInput) => ipcRenderer.invoke(IPC.neural.setActionAccess, input) as Promise<NeuralActionAccess>,
    listActionProjects: (input: NeuralActionAccessQuery) => ipcRenderer.invoke(IPC.neural.listActionProjects, input) as Promise<NeuralActionProject[]>,
    listActionClips: (input: NeuralActionProjectQuery) => ipcRenderer.invoke(IPC.neural.listActionClips, input) as Promise<NeuralActionClips>,
    proposeLockAction: (input: NeuralProposeLockActionInput) => ipcRenderer.invoke(IPC.neural.proposeLockAction, input) as Promise<NeuralLockActionView>,
    proposeEditorPackage: (input: NeuralProposeEditorPackageInput) => ipcRenderer.invoke(IPC.neural.proposeEditorPackage, input) as Promise<NeuralLockActionView>,
    undoEditorAction: (input: NeuralUndoEditorActionInput) => ipcRenderer.invoke(IPC.neural.undoEditorAction, input) as Promise<NeuralLockActionView>,
    proposeEditorAction: (input: NeuralProposeEditorActionInput) => ipcRenderer.invoke(IPC.neural.proposeEditorAction, input) as Promise<NeuralLockActionView>,
    listProductionProjects: (input: NeuralActionAccessQuery) => ipcRenderer.invoke(IPC.neural.listProductionProjects, input) as Promise<NeuralProductionProject[]>,
    getProductionWorkspace: (input: NeuralProductionProjectQuery) => ipcRenderer.invoke(IPC.neural.getProductionWorkspace, input) as Promise<NeuralProductionWorkspace>,
    planRunPodBudget: (input: NeuralProductionProjectQuery & { maxUsd: number; maxMinutes: number }) => ipcRenderer.invoke(IPC.neural.planRunPodBudget, input) as Promise<NeuralProductionStatusLine[]>,
    proposeProductionAction: (input: NeuralProductionProposeInput) => ipcRenderer.invoke(IPC.neural.proposeProductionAction, input) as Promise<NeuralProductionPlanView>,
    confirmProductionAction: (input: NeuralProductionConfirmInput) => ipcRenderer.invoke(IPC.neural.confirmProductionAction, input) as Promise<NeuralProductionPlanView>,
    reconcileProductionAction: (input: NeuralProductionReconcileInput) => ipcRenderer.invoke(IPC.neural.reconcileProductionAction, input) as Promise<NeuralProductionPlanView>,
    closeProductionAction: (input: NeuralProductionReconcileInput) => ipcRenderer.invoke(IPC.neural.closeProductionAction, input) as Promise<NeuralProductionPlanView>,
    getMission: (input: NeuralProductionProjectQuery) => ipcRenderer.invoke(IPC.neural.getMission, input) as Promise<NeuralMissionView>,
    startMission: (input: NeuralMissionStartInput) => ipcRenderer.invoke(IPC.neural.startMission, input) as Promise<NeuralMissionView>,
    endMission: (input: NeuralMissionEndInput) => ipcRenderer.invoke(IPC.neural.endMission, input) as Promise<NeuralMissionView>,
    listUnresolvedActions: (input: NeuralActionAccessQuery) => ipcRenderer.invoke(IPC.neural.listUnresolvedActions, input) as Promise<NeuralUnresolvedList>,
    checkAllUnresolvedActions: (input: NeuralActionAccessQuery) => ipcRenderer.invoke(IPC.neural.checkAllUnresolvedActions, input) as Promise<NeuralCheckAllResult>,
    getCapabilityCatalog: (input: NeuralActionAccessQuery) => ipcRenderer.invoke(IPC.neural.getCapabilityCatalog, input) as Promise<NeuralCapabilityCatalog>,
    confirmLockAction: (input: NeuralConfirmLockActionInput) => ipcRenderer.invoke(IPC.neural.confirmLockAction, input) as Promise<NeuralLockActionView>,
    listLockActions: (input: NeuralActionProjectQuery) => ipcRenderer.invoke(IPC.neural.listLockActions, input) as Promise<NeuralLockActionView[]>,
    reconcileLockAction: (input: NeuralReconcileLockActionInput) => ipcRenderer.invoke(IPC.neural.reconcileLockAction, input) as Promise<NeuralLockActionView>,
    getWebResearch:(input:NeuralWebResearchQuery)=>ipcRenderer.invoke(IPC.neural.getWebResearch,input) as Promise<NeuralWebResearchSnapshot>,
    runWebResearch:(input:NeuralWebResearchRequest)=>ipcRenderer.invoke(IPC.neural.runWebResearch,input) as Promise<NeuralWebResearchSnapshot>,
    setWebBudget:(input:NeuralWebBudgetInput)=>ipcRenderer.invoke(IPC.neural.setWebBudget,input) as Promise<void>,
    createWebCandidate:(input:NeuralWebCandidateInput)=>ipcRenderer.invoke(IPC.neural.createWebCandidate,input) as Promise<NeuralMemoryCard>,
    inspectVideo: (input:NeuralVisionInspectionInput) => ipcRenderer.invoke(IPC.neural.inspectVideo,input) as Promise<NeuralVisionInspection>,
    getVisionCatalog: (input: NeuralVisionQuery) => ipcRenderer.invoke(IPC.neural.getVisionCatalog,input) as Promise<NeuralVisionSnapshot>,
    getKnowledge: (input: NeuralKnowledgeQuery) => ipcRenderer.invoke(IPC.neural.getKnowledge,input) as Promise<NeuralKnowledgeSnapshot>,
    exportMemory: (input: NeuralTransferQuery) => ipcRenderer.invoke(IPC.neural.exportMemory,input) as Promise<NeuralTransferExport>,
    importMemory: (input: NeuralTransferImport) => ipcRenderer.invoke(IPC.neural.importMemory,input) as Promise<NeuralTransferResult>,
    getGraph: (input: NeuralGraphQuery) => ipcRenderer.invoke(IPC.neural.getGraph, input) as Promise<NeuralGraphSnapshot>,
    setFeature: (input: NeuralSetFeatureInput) => ipcRenderer.invoke(IPC.neural.setFeature, input) as Promise<NeuralSnapshot>,
    getSnapshot: () => ipcRenderer.invoke(IPC.neural.getSnapshot) as Promise<NeuralSnapshot>,
    setEnabled: (input: NeuralSetEnabledInput) =>
      ipcRenderer.invoke(IPC.neural.setEnabled, input) as Promise<NeuralSnapshot>,
    listLibrary: (input: NeuralLibraryQuery) => ipcRenderer.invoke(IPC.neural.listLibrary, input) as Promise<NeuralLibraryPage>,
    createMemory: (input: NeuralCreateMemoryInput) => ipcRenderer.invoke(IPC.neural.createMemory, input) as Promise<NeuralMemoryCard>,
    reviewMemory: (input: NeuralReviewMemoryInput) => ipcRenderer.invoke(IPC.neural.reviewMemory, input) as Promise<void>,
    getContinuity: (input: { expectedAccountId: string }) => ipcRenderer.invoke(IPC.neural.getContinuity, input) as Promise<NeuralContinuitySnapshot>,
    setContinuityEnabled: (input: NeuralSetContinuityInput) => ipcRenderer.invoke(IPC.neural.setContinuityEnabled, input) as Promise<NeuralContinuitySnapshot>,
    prepareHandoff: (input: NeuralContinuityRequest) => ipcRenderer.invoke(IPC.neural.prepareHandoff, input) as Promise<NeuralContinuityHandoff>,
    getChat: (input: NeuralChatQuery) => ipcRenderer.invoke(IPC.neural.getChat, input) as Promise<NeuralChatSnapshot>,
    sendChat: (input: NeuralChatSendInput) => ipcRenderer.invoke(IPC.neural.sendChat, input) as Promise<NeuralChatSendResult>,
    saveChatMemory: (input: NeuralChatSaveMemoryInput) => ipcRenderer.invoke(IPC.neural.saveChatMemory, input) as Promise<NeuralChatSaveMemoryResult>,
    clearChat: (input: NeuralChatQuery) => ipcRenderer.invoke(IPC.neural.clearChat, input) as Promise<NeuralChatSnapshot>,
    studyVisualReferences: (input: NeuralVisualStudyInput) =>
      ipcRenderer.invoke(IPC.neural.studyVisualReferences, input) as Promise<NeuralVisualStudyResult>,
    saveCinematographyMemory: (input: NeuralSaveCinematographyInput) =>
      ipcRenderer.invoke(IPC.neural.saveCinematographyMemory, input) as Promise<NeuralMemoryCard>,
    planMusicCinematography: (input: NeuralCinematographyPlanInput) =>
      ipcRenderer.invoke(IPC.neural.planMusicCinematography, input) as Promise<NeuralCinematographyPlanResult>,
    recordDecisionFeedback: (input: NeuralDecisionFeedbackInput) =>
      ipcRenderer.invoke(IPC.neural.recordDecisionFeedback, input) as Promise<NeuralDecisionFeedbackResult>,
    getCinematographyMetrics: (input: NeuralChatQuery) =>
      ipcRenderer.invoke(IPC.neural.getCinematographyMetrics, input) as Promise<NeuralCinematographyMetricsSnapshot>,
    exportObsidianMarkdown: (input: NeuralObsidianExportInput) =>
      ipcRenderer.invoke(IPC.neural.exportObsidianMarkdown, input) as Promise<NeuralObsidianExportResult>,
    importObsidianMarkdown: (input: NeuralObsidianImportInput) =>
      ipcRenderer.invoke(IPC.neural.importObsidianMarkdown, input) as Promise<NeuralObsidianImportResult>,
  },
  atlasPreviewShows: {
    list: () => ipcRenderer.invoke(IPC.atlasPreviewShows.list) as Promise<PreviewShowView[]>,
    create: (input: { name: string; songs: { projectId: string; trackId: string }[]; secondaryChannelId: string | null }) => ipcRenderer.invoke(IPC.atlasPreviewShows.create, input) as Promise<PreviewShowView>,
    get: (id: string) => ipcRenderer.invoke(IPC.atlasPreviewShows.get, id) as Promise<PreviewShowView>,
    reorder: (id: string, songs: string[]) => ipcRenderer.invoke(IPC.atlasPreviewShows.reorder, id, songs) as Promise<PreviewShowView>,
    start: (id: string, revision: number, config: PreviewAutomaticConfig, paid: boolean, consent: boolean) => ipcRenderer.invoke(IPC.atlasPreviewShows.start, id, revision, config, paid, consent) as Promise<PreviewShowView>,
    pauseImages: (id: string) => ipcRenderer.invoke(IPC.atlasPreviewShows.pauseImages, id) as Promise<PreviewShowView>,
    resumeImages: (id: string, paid: boolean, consent: boolean) => ipcRenderer.invoke(IPC.atlasPreviewShows.resumeImages, id, paid, consent) as Promise<PreviewShowView>,
    applyVisual: (id: string, previewId: string) => ipcRenderer.invoke(IPC.atlasPreviewShows.applyVisual, id, previewId) as Promise<PreviewProject>,
    startProof: (id: string, confirmed: boolean, preset?: ComfyBuiltInPreset, videoModel?: string) => ipcRenderer.invoke(IPC.atlasPreviewShows.startProof, id, confirmed, preset, videoModel) as Promise<PreviewShowView>,
    approveProof: (id: string, preset: ComfyBuiltInPreset) => ipcRenderer.invoke(IPC.atlasPreviewShows.approveProof, id, preset) as Promise<PreviewShowView>,
    startVideos: (id: string, confirmed: boolean, videoModel?: string) => ipcRenderer.invoke(IPC.atlasPreviewShows.startVideos, id, confirmed, videoModel) as Promise<PreviewShowView>,
    pauseVideos: (id: string) => ipcRenderer.invoke(IPC.atlasPreviewShows.pauseVideos, id) as Promise<PreviewShowView>,
    acceptVideo: (id: string, previewId: string, sceneId: string) => ipcRenderer.invoke(IPC.atlasPreviewShows.acceptVideo, id, previewId, sceneId) as Promise<PreviewShowView>,
    assemble: (id: string) => ipcRenderer.invoke(IPC.atlasPreviewShows.assemble, id) as Promise<{ editorProjectId: string }>,
    remove: (id: string) => ipcRenderer.invoke(IPC.atlasPreviewShows.remove, id) as Promise<void>,
  },
  atlasPreview: {
    catalog: () => ipcRenderer.invoke(IPC.atlasPreview.catalog) as Promise<PreviewCatalog>,
    create: (input: { projectId: string; trackId: string; mode: PreviewProject['mode']; importLive: boolean; secondaryChannelId?: string | null }) => ipcRenderer.invoke(IPC.atlasPreview.create, input) as Promise<PreviewProject>,
    remove: (id: string) => ipcRenderer.invoke(IPC.atlasPreview.remove, id) as Promise<void>,
    get: (id: string) => ipcRenderer.invoke(IPC.atlasPreview.get, id) as Promise<PreviewProject>,
    patch: (id: string, revision: number, edit: PreviewEdit) => ipcRenderer.invoke(IPC.atlasPreview.patch, id, revision, edit) as Promise<PreviewProject>,
    importReference: (id: string, revision: number, role: PreviewReference['role']) => ipcRenderer.invoke(IPC.atlasPreview.importReference, id, revision, role) as Promise<PreviewProject | null>,
    seedCuts: (id: string, revision: number, analyze: boolean) => ipcRenderer.invoke(IPC.atlasPreview.seedCuts, id, revision, analyze) as Promise<PreviewProject>,
    reviewImages: (id: string, withAi: boolean) => ipcRenderer.invoke(IPC.atlasPreview.reviewImages, id, withAi) as Promise<import('../shared/atlasPreview/imageReview').PreviewImageReview>,
    waveform: (id: string) => ipcRenderer.invoke(IPC.atlasPreview.waveform, id) as Promise<import('../shared/editor/types').EditorWaveform>,
    guide: (id: string, layoutId: string, cameraId: string) => ipcRenderer.invoke(IPC.atlasPreview.guide, id, layoutId, cameraId) as Promise<string>,
    generate: (id: string, revision: number, scenes: string[], confirmedPaidRun: boolean, uploadConsent: boolean) => ipcRenderer.invoke(IPC.atlasPreview.generate, id, revision, scenes, confirmedPaidRun, uploadConsent) as Promise<PreviewProject>,
    startAutomatic: (id:string,revision:number,config:PreviewAutomaticConfig,paid:boolean,consent:boolean) => ipcRenderer.invoke(IPC.atlasPreview.startAutomatic,id,revision,config,paid,consent) as Promise<PreviewProject>,
    pauseAutomatic: (id:string,revision:number) => ipcRenderer.invoke(IPC.atlasPreview.pauseAutomatic,id,revision) as Promise<PreviewProject>,
    resumeAutomatic: (id:string,revision:number,paid:boolean,consent:boolean) => ipcRenderer.invoke(IPC.atlasPreview.resumeAutomatic,id,revision,paid,consent) as Promise<PreviewProject>,
    finishAutomatic: (id:string,revision:number) => ipcRenderer.invoke(IPC.atlasPreview.finishAutomatic,id,revision) as Promise<PreviewProject>,
    resetIdea: (id:string,revision:number) => ipcRenderer.invoke(IPC.atlasPreview.resetIdea,id,revision) as Promise<PreviewProject>,
    regenerateReference: (id:string,revision:number,input:PreviewReferenceRegenerateInput) => ipcRenderer.invoke(IPC.atlasPreview.regenerateReference,id,revision,input) as Promise<PreviewProject>,
    selectReferenceVersion: (id:string,revision:number,key:string,referenceId:string) => ipcRenderer.invoke(IPC.atlasPreview.selectReferenceVersion,id,revision,key,referenceId) as Promise<PreviewProject>,
    importAutomaticReference: (id:string,revision:number,key:string) => ipcRenderer.invoke(IPC.atlasPreview.importAutomaticReference,id,revision,key) as Promise<PreviewProject|null>,
    reconcileFlow: (id:string,revision:number,confirmResetUnverified=false) => ipcRenderer.invoke(IPC.atlasPreview.reconcileFlow,id,revision,confirmResetUnverified) as Promise<PreviewProject>,
    videoGet: (id:string) => ipcRenderer.invoke(IPC.atlasPreview.videoGet,id) as Promise<import('../shared/atlasPreview/videoProduction').PreviewVideoProduction|null>,
    videoPrepare: (id:string,revision:number) => ipcRenderer.invoke(IPC.atlasPreview.videoPrepare,id,revision) as Promise<import('../shared/atlasPreview/videoProduction').PreviewVideoProduction>,
    videoControl: (id:string,revision:number,action:import('../shared/atlasPreview/videoProduction').PreviewVideoAction,confirmed:boolean,sceneId?:string) => ipcRenderer.invoke(IPC.atlasPreview.videoControl,id,revision,action,confirmed,sceneId) as Promise<import('../shared/atlasPreview/videoProduction').PreviewVideoProduction>,
    chatGet: (id: string) => ipcRenderer.invoke(IPC.atlasPreview.chatGet, id) as Promise<PreviewAiChatSnapshot>,
    chatSend: (input: PreviewAiSendInput) => ipcRenderer.invoke(IPC.atlasPreview.chatSend, input) as Promise<PreviewAiSendResult>,
    chatClear: (id: string) => ipcRenderer.invoke(IPC.atlasPreview.chatClear, id) as Promise<PreviewAiChatSnapshot>,
    conceptGet: (id: string) => ipcRenderer.invoke(IPC.atlasPreview.conceptGet, id) as Promise<import('../shared/atlasPreview/concept').PreviewConceptSnapshot>,
    conceptSave: (input: import('../shared/atlasPreview/concept').PreviewConceptSaveInput) => ipcRenderer.invoke(IPC.atlasPreview.conceptSave, input) as Promise<void>,
    conceptAsk: (input: import('../shared/atlasPreview/concept').PreviewConceptAskInput) => ipcRenderer.invoke(IPC.atlasPreview.conceptAsk, input) as Promise<import('../shared/atlasPreview/concept').PreviewConceptSnapshot>,
    voicesGet: (id: string) => ipcRenderer.invoke(IPC.atlasPreview.voicesGet, id) as Promise<import('../shared/atlasPreview/voices').PreviewVoiceSnapshot>,
    voicesListen: (id: string, secondaryChannelId: string | null) => ipcRenderer.invoke(IPC.atlasPreview.voicesListen, id, secondaryChannelId) as Promise<import('../shared/atlasPreview/voices').PreviewVoiceSnapshot>,
    voicesCancel: (id: string) => ipcRenderer.invoke(IPC.atlasPreview.voicesCancel, id) as Promise<import('../shared/atlasPreview/voices').PreviewVoiceSnapshot>,
    voicesSave: (input: import('../shared/atlasPreview/voices').PreviewVoiceSaveInput) => ipcRenderer.invoke(IPC.atlasPreview.voicesSave, input) as Promise<import('../shared/atlasPreview/voices').PreviewVoiceSnapshot>,
    voicesManual: (id: string, secondaryChannelId: string | null) => ipcRenderer.invoke(IPC.atlasPreview.voicesManual, id, secondaryChannelId) as Promise<import('../shared/atlasPreview/voices').PreviewVoiceSnapshot>,
    voicesTogether: (id: string, secondaryChannelId: string | null) => ipcRenderer.invoke(IPC.atlasPreview.voicesTogether, id, secondaryChannelId) as Promise<import('../shared/atlasPreview/voices').PreviewVoiceSnapshot>,
  },
  liveDirector: {
    getWorkspace: (projectId: string) =>
      ipcRenderer.invoke(IPC.liveDirector.getWorkspace, projectId) as Promise<LiveDirectorWorkspaceSnapshot>,
    savePlan: (projectId: string, plan: LiveDirectorProjectPlan) =>
      ipcRenderer.invoke(IPC.liveDirector.savePlan, projectId, plan) as Promise<LiveDirectorProjectPlan>,
    proposeConcepts: (input: LiveDirectorProposeConceptsInput) =>
      ipcRenderer.invoke(IPC.liveDirector.proposeConcepts, input) as Promise<LiveDirectorWorkspaceSnapshot>,
    generateDirection: (input: LiveDirectorGenerateDirectionInput) =>
      ipcRenderer.invoke(IPC.liveDirector.generateDirection, input) as Promise<LiveDirectorWorkspaceSnapshot>,
    refineScene: (input: LiveDirectorRefineSceneInput) =>
      ipcRenderer.invoke(IPC.liveDirector.refineScene, input) as Promise<LiveDirectorWorkspaceSnapshot>,
    sendToFlow: (input: LiveDirectorSendToFlowInput) =>
      ipcRenderer.invoke(IPC.liveDirector.sendToFlow, input) as Promise<LiveDirectorSendToFlowResult>,
    syncFlowApproved: (projectId: string) =>
      ipcRenderer.invoke(IPC.liveDirector.syncFlowApproved, projectId) as Promise<LiveDirectorSyncFlowResult>,
    prepareLipSyncQueue: (input: LiveDirectorPrepareLipSyncInput) =>
      ipcRenderer.invoke(IPC.liveDirector.prepareLipSyncQueue, input) as Promise<LiveDirectorPrepareLipSyncResult>,
    prepareInstrumental: (input: LiveDirectorPrepareInstrumentalInput) =>
      ipcRenderer.invoke(IPC.liveDirector.prepareInstrumental, input) as Promise<LiveDirectorWorkspaceSnapshot>,
    exportDualAudios: (input: LiveDirectorExportDualAudioInput) =>
      ipcRenderer.invoke(IPC.liveDirector.exportDualAudios, input) as Promise<LiveDirectorExportDualAudioResult>,
    analyzeMusic: (input: LiveDirectorAnalyzeMusicInput) =>
      ipcRenderer.invoke(IPC.liveDirector.analyzeMusic, input) as Promise<LiveDirectorWorkspaceSnapshot>,
    importTrack: (input: LiveDirectorImportTrackInput) =>
      ipcRenderer.invoke(IPC.liveDirector.importTrack, input) as Promise<LiveDirectorImportTrackResult>,
    getNeuralPanel: (projectId: string) =>
      ipcRenderer.invoke(IPC.liveDirector.getNeuralPanel, projectId) as Promise<LiveDirectorNeuralPanelSnapshot>,
    saveNeuralRule: (input: LiveDirectorSaveNeuralRuleInput) =>
      ipcRenderer.invoke(IPC.liveDirector.saveNeuralRule, input) as Promise<LiveDirectorNeuralPanelSnapshot>,
    reviewNeuralRule: (input: LiveDirectorReviewNeuralRuleInput) =>
      ipcRenderer.invoke(IPC.liveDirector.reviewNeuralRule, input) as Promise<LiveDirectorNeuralPanelSnapshot>,
    deleteShow: (projectId: string) =>
      ipcRenderer.invoke(IPC.liveDirector.deleteShow, projectId) as Promise<LiveDirectorDeleteShowResult>,
    listSceneTakes: (projectId: string) =>
      ipcRenderer.invoke(IPC.liveDirector.listSceneTakes, projectId) as Promise<LiveDirectorSceneTakes[]>,
    selectSceneTake: (projectId: string, sceneId: string, takePath: string) =>
      ipcRenderer.invoke(IPC.liveDirector.selectSceneTake, projectId, sceneId, takePath) as Promise<LiveDirectorSelectTakeResult>,
    generateSceneTakes: (projectId: string, sceneId: string) =>
      ipcRenderer.invoke(IPC.liveDirector.generateSceneTakes, projectId, sceneId) as Promise<void>,
    assembleEditor: (projectId: string) =>
      ipcRenderer.invoke(IPC.liveDirector.assembleEditor, projectId) as Promise<LiveDirectorAssembleEditorResult>,
    listTasks: (projectId?: string) =>
      ipcRenderer.invoke(IPC.liveDirector.listTasks, projectId) as Promise<LiveDirectorBackgroundTask[]>,
    onTaskEvent: (callback: (task: LiveDirectorBackgroundTask) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, task: LiveDirectorBackgroundTask) => callback(task)
      ipcRenderer.on(IPC.liveDirector.taskEvent, listener)
      return () => {
        ipcRenderer.removeListener(IPC.liveDirector.taskEvent, listener)
      }
    },
  },
  teamChat: {
    listRooms: () => ipcRenderer.invoke(IPC.teamChat.listRooms) as Promise<TeamChatRoom[]>,
    listDirectory: () => ipcRenderer.invoke(IPC.teamChat.listDirectory) as Promise<TeamChatPeer[]>,
    listMembers: (roomId: string) =>
      ipcRenderer.invoke(IPC.teamChat.listMembers, roomId) as Promise<TeamChatMember[]>,
    listMessages: (roomId: string) =>
      ipcRenderer.invoke(IPC.teamChat.listMessages, roomId) as Promise<TeamChatMessage[]>,
    openDm: (userId: string) =>
      ipcRenderer.invoke(IPC.teamChat.openDm, userId) as Promise<TeamChatRoom>,
    createGroup: (input: TeamChatCreateGroupInput) =>
      ipcRenderer.invoke(IPC.teamChat.createGroup, input) as Promise<TeamChatRoom>,
    addGroupMembers: (roomId: string, memberIds: string[]) =>
      ipcRenderer.invoke(IPC.teamChat.addGroupMembers, roomId, memberIds) as Promise<TeamChatMember[]>,
    hideForMe: (roomId: string) =>
      ipcRenderer.invoke(IPC.teamChat.hideForMe, roomId) as Promise<void>,
    sendMessage: (input: TeamChatSendInput | string) =>
      ipcRenderer.invoke(IPC.teamChat.sendMessage, input) as Promise<TeamChatMessage>,
    listOnline: () => ipcRenderer.invoke(IPC.teamChat.listOnline) as Promise<TeamChatPeer[]>,
    setActiveRoom: (roomId: string | null) =>
      ipcRenderer.invoke(IPC.teamChat.setActiveRoom, roomId) as Promise<void>,
    setTyping: (roomId: string, typing: boolean) =>
      ipcRenderer.invoke(IPC.teamChat.setTyping, roomId, typing) as Promise<void>,
    onMessage: (callback: (message: TeamChatMessage) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: TeamChatMessage) => callback(data)
      ipcRenderer.on(IPC.teamChat.message, listener)
      return () => {
        ipcRenderer.removeListener(IPC.teamChat.message, listener)
      }
    },
    onTyping: (callback: (event: TeamChatTyping) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: TeamChatTyping) => callback(data)
      ipcRenderer.on(IPC.teamChat.typing, listener)
      return () => {
        ipcRenderer.removeListener(IPC.teamChat.typing, listener)
      }
    },
    onPresence: (callback: (peers: TeamChatPeer[]) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: TeamChatPeer[]) => callback(data)
      ipcRenderer.on(IPC.teamChat.presence, listener)
      return () => {
        ipcRenderer.removeListener(IPC.teamChat.presence, listener)
      }
    },
    onPeerOnline: (callback: (peer: TeamChatPeer) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: TeamChatPeer) => callback(data)
      ipcRenderer.on(IPC.teamChat.peerOnline, listener)
      return () => {
        ipcRenderer.removeListener(IPC.teamChat.peerOnline, listener)
      }
    },
    onOpenChat: (callback: (roomId?: string | null) => void) => {
      const listener = (_: Electron.IpcRendererEvent, roomId?: string | null) => callback(roomId)
      ipcRenderer.on(IPC.teamChat.openChat, listener)
      return () => {
        ipcRenderer.removeListener(IPC.teamChat.openChat, listener)
      }
    },
  },
  codex: {
    status: () => ipcRenderer.invoke(IPC.codex.status) as Promise<CodexStatus>,
    connect: () => ipcRenderer.invoke(IPC.codex.connect) as Promise<CodexStatus>,
    disconnect: () => ipcRenderer.invoke(IPC.codex.disconnect) as Promise<void>,
    accountRead: () =>
      ipcRenderer.invoke(IPC.codex.accountRead) as Promise<CodexAccountInfo | null>,
    loginStart: (type?: string) =>
      ipcRenderer.invoke(IPC.codex.loginStart, type) as Promise<CodexLoginStartResult>,
    loginCancel: () => ipcRenderer.invoke(IPC.codex.loginCancel) as Promise<void>,
    logout: () => ipcRenderer.invoke(IPC.codex.logout) as Promise<void>,
    healthCheck: () => ipcRenderer.invoke(IPC.codex.healthCheck) as Promise<CodexStatus>,
    listModels: () =>
      ipcRenderer.invoke(IPC.codex.listModels) as Promise<{
        models: Array<{ id: string; label: string; description?: string }>
        configured: string | null
        effective: string
      }>,
    onAuthStateChanged: (callback: (status: CodexStatus) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: CodexStatus) => callback(data)
      ipcRenderer.on(IPC.codex.authStateChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.codex.authStateChanged, listener)
      }
    },
    onLoginUrl: (callback: (payload: { authUrl: string; userCode?: string }) => void) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        data: { authUrl: string; userCode?: string },
      ) => callback(data)
      ipcRenderer.on(IPC.codex.loginUrl, listener)
      return () => {
        ipcRenderer.removeListener(IPC.codex.loginUrl, listener)
      }
    },
    dismissOnboarding: () =>
      ipcRenderer.invoke(IPC.codex.onboardingDismissed) as Promise<void>,
    isOnboardingDismissed: () =>
      ipcRenderer.invoke(IPC.codex.isOnboardingDismissed) as Promise<boolean>,
  },
  agents: {
    getCapabilities: () =>
      ipcRenderer.invoke(IPC.agents.getCapabilities) as Promise<AgentModelsBundle>,
    listProviders: () =>
      ipcRenderer.invoke(IPC.agents.listProviders) as Promise<import('../shared/ai/providers').AtlasAiProvidersSnapshot>,
    refreshModels: (provider?: AgentProviderId) =>
      ipcRenderer.invoke(IPC.agents.refreshModels, provider) as Promise<
        AgentModelSnapshot | AgentModelsBundle
      >,
    setDefaultModel: (provider: AgentProviderId, model: string) =>
      ipcRenderer.invoke(IPC.agents.setDefaultModel, provider, model) as Promise<AgentModelSnapshot>,
    setReasoningEffort: (provider: AgentProviderId, effort: string) =>
      ipcRenderer.invoke(
        IPC.agents.setReasoningEffort,
        provider,
        effort,
      ) as Promise<AgentModelSnapshot>,
    onCapabilitiesChanged: (callback: (bundle: AgentModelsBundle) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: AgentModelsBundle) => callback(data)
      ipcRenderer.on(IPC.agents.capabilitiesChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.agents.capabilitiesChanged, listener)
      }
    },
  },
  chat: {
    listConversations: () =>
      ipcRenderer.invoke(IPC.chat.listConversations) as Promise<ChatConversation[]>,
    getConversation: (id: string) =>
      ipcRenderer.invoke(IPC.chat.getConversation, id) as Promise<ChatConversationDetail | null>,
    createConversation: (input?: {
      title?: string
      projectId?: string | null
      useProjectContext?: boolean
      lastAgent?: ChatAgentId | null
      modelOverride?: string | null
      effortOverride?: string | null
    }) => ipcRenderer.invoke(IPC.chat.createConversation, input) as Promise<ChatConversation>,
    renameConversation: (id: string, title: string) =>
      ipcRenderer.invoke(IPC.chat.renameConversation, id, title) as Promise<ChatConversation | null>,
    setContext: (
      id: string,
      patch: {
        projectId?: string | null
        useProjectContext?: boolean
        lastAgent?: ChatAgentId | null
        modelOverride?: string | null
        effortOverride?: string | null
      },
    ) => ipcRenderer.invoke(IPC.chat.setContext, id, patch) as Promise<ChatConversation | null>,
    removeConversation: (id: string) =>
      ipcRenderer.invoke(IPC.chat.removeConversation, id) as Promise<boolean>,
    sendMessage: (request: ChatSendMessageRequest) =>
      ipcRenderer.invoke(IPC.chat.sendMessage, request) as Promise<ChatSendMessageResult>,
    confirmActions: (conversationId: string, accepted: boolean) =>
      ipcRenderer.invoke(IPC.chat.confirmActions, conversationId, accepted) as Promise<ChatSendMessageResult>,
    agentStatus: () =>
      ipcRenderer.invoke(IPC.chat.agentStatus) as Promise<ChatAgentStatusSnapshot>,
    prepareAttachments: (paths: string[]) =>
      ipcRenderer.invoke(IPC.chat.prepareAttachments, paths) as Promise<ChatAttachment[]>,
    onProgress: (callback: (event: ChatProgressEvent) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: ChatProgressEvent) => callback(data)
      ipcRenderer.on(IPC.chat.progress, listener)
      return () => {
        ipcRenderer.removeListener(IPC.chat.progress, listener)
      }
    },
  },
  dialog: {
    selectFolder: (options?: SelectFolderOptions) =>
      ipcRenderer.invoke(IPC.dialog.selectFolder, options) as Promise<string | null>,
    selectImage: (options?: SelectFolderOptions) => ipcRenderer.invoke(IPC.dialog.selectImage, options) as Promise<string | null>,
    selectAudio: (options?: SelectFolderOptions) =>
      ipcRenderer.invoke(IPC.dialog.selectAudio, options) as Promise<string | null>,
    selectTextDocument: (options?: SelectFolderOptions) =>
      ipcRenderer.invoke(
        IPC.dialog.selectTextDocument,
        options,
      ) as Promise<SelectedTextDocument | null>,
    readImageDataUrl: (filePath: string) =>
      ipcRenderer.invoke(IPC.dialog.readImageDataUrl, filePath) as Promise<string | null>,
    selectFiles: (options?: SelectFolderOptions) => ipcRenderer.invoke(IPC.dialog.selectFiles, options) as Promise<string[]>,
    selectImages: (options?: SelectFolderOptions) => ipcRenderer.invoke(IPC.dialog.selectImages, options) as Promise<string[]>,
    selectExecutable: () =>
      ipcRenderer.invoke(IPC.dialog.selectExecutable) as Promise<string | null>,
  },
  lipSyncRefs: {
    completedProjectIds: () => ipcRenderer.invoke(IPC.lipSyncRefs.completedProjectIds) as Promise<string[]>,
    list: (filters?: LipSyncRefListFilters) =>
      ipcRenderer.invoke(IPC.lipSyncRefs.list, filters) as Promise<LipSyncRef[]>,
    create: (input: LipSyncRefCreateInput) =>
      ipcRenderer.invoke(IPC.lipSyncRefs.create, input) as Promise<LipSyncRef>,
    createMany: (imagePaths: string[], projectId?: string | null, subject?: LipSyncSubject) =>
      ipcRenderer.invoke(IPC.lipSyncRefs.createMany, imagePaths, projectId, subject) as Promise<
        LipSyncRef[]
      >,
    update: (id: string, patch: LipSyncRefUpdateInput) =>
      ipcRenderer.invoke(IPC.lipSyncRefs.update, id, patch) as Promise<LipSyncRef | null>,
    setAudio: (id: string, audioPath: string) =>
      ipcRenderer.invoke(IPC.lipSyncRefs.setAudio, id, audioPath) as Promise<LipSyncRef | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.lipSyncRefs.remove, id) as Promise<boolean>,
    removeByProject: (projectId: string, subject?: LipSyncSubject) =>
      ipcRenderer.invoke(IPC.lipSyncRefs.removeByProject, projectId, subject) as Promise<number>,
    archiveByProject: (projectId: string, subject?: LipSyncSubject) =>
      ipcRenderer.invoke(IPC.lipSyncRefs.archiveByProject, projectId, subject) as Promise<
        LipSyncRef[]
      >,
    scanFolder: (folder: string, options?: { projectId?: string | null; autoPull?: boolean }) =>
      ipcRenderer.invoke(IPC.lipSyncRefs.scanFolder, folder, options) as Promise<LipSyncFolderScan>,
    getFlowProjectPromptDocument: (projectId: string) =>
      ipcRenderer.invoke(IPC.lipSyncRefs.getFlowProjectPromptDocument, projectId) as Promise<LipSyncDirectionDoc | null>,
    watchSceneImages: (projectId: string | null) =>
      ipcRenderer.invoke(
        IPC.lipSyncRefs.watchSceneImages,
        projectId,
      ) as Promise<LipSyncSceneImagesSnapshot>,
    onSceneImagesChanged: (callback: (snapshot: LipSyncSceneImagesSnapshot) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: LipSyncSceneImagesSnapshot) =>
        callback(data)
      ipcRenderer.on(IPC.lipSyncRefs.sceneImagesChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.lipSyncRefs.sceneImagesChanged, listener)
      }
    },
  },
  comfy: {
    selectModelSyncFolder: () => ipcRenderer.invoke(IPC.comfy.selectModelSyncFolder) as Promise<string | null>,
    listModelSyncVolumes: () => ipcRenderer.invoke(IPC.comfy.listModelSyncVolumes) as Promise<ModelSyncVolume[]>,
    prepareModelSync: (volumeId: string) => ipcRenderer.invoke(IPC.comfy.prepareModelSync, volumeId) as Promise<ModelSyncPlan>,
    getModelSyncStatus: () => ipcRenderer.invoke(IPC.comfy.getModelSyncStatus) as Promise<ModelSyncStatus>,
    startModelSync: (planId: string) => ipcRenderer.invoke(IPC.comfy.startModelSync, planId) as Promise<ModelSyncStatus>,
    cancelModelSync: () => ipcRenderer.invoke(IPC.comfy.cancelModelSync) as Promise<void>,
    getConfig: () => ipcRenderer.invoke(IPC.comfy.getConfig) as Promise<ComfyConfig>,
    saveConfig: (patch: ComfyConfigPatch) =>
      ipcRenderer.invoke(IPC.comfy.saveConfig, patch) as Promise<ComfyConfig>,
    validateCredentials: () =>
      ipcRenderer.invoke(IPC.comfy.validateCredentials) as Promise<ComfyCredentialsValidationReport>,
    importWorkflow: () => ipcRenderer.invoke(IPC.comfy.importWorkflow) as Promise<ComfyConfig | null>,
    testConnection: (baseUrl?: string) =>
      ipcRenderer.invoke(IPC.comfy.testConnection, baseUrl) as Promise<ComfyConnectionInfo>,
    discoverUrl: () => ipcRenderer.invoke(IPC.comfy.discoverUrl) as Promise<ComfyDiscoverResult>,
    getRunpodStatus: (options?: { force?: boolean }) =>
      ipcRenderer.invoke(IPC.comfy.getRunpodStatus, options) as Promise<RunpodInfraStatus>,
    setupGlobalModelLibrary: (request: { name: string; volumeId?: string; acceptStorageCost: boolean }) =>
      ipcRenderer.invoke(IPC.comfy.setupGlobalModelLibrary, request) as Promise<{ config: ComfyConfig; created: boolean; volumeId: string }>,
    getCachedRunpodStatus: () =>
      ipcRenderer.invoke(IPC.comfy.getCachedRunpodStatus) as Promise<RunpodInfraStatus | null>,
    getRunpodGpuSelectionState: () =>
      ipcRenderer.invoke(IPC.comfy.getRunpodGpuSelectionState) as Promise<RunpodGpuSelectionLiveState>,
    previewRunpodGpuSelection: (options?: {
      targetPreset?: LtxPresetRuntimeId
      useNetworkVolume?: boolean
      preferredStorageName?: string
      useGlobalVolume?: boolean
      preferredGlobalVolumeName?: string
      maxUsdPerHour?: number
      strategy?: RunpodSelectionStrategy
      sceneCountEstimate?: number
    }) =>
      ipcRenderer.invoke(IPC.comfy.previewRunpodGpuSelection, options) as Promise<{
        runpodApiKeyAvailable: boolean
        plan: RunpodSelectionPlan | null
        liveState: RunpodGpuSelectionLiveState
        error?: string
      }>,
    onRunpodGpuSelectionUpdated: (callback: (state: RunpodGpuSelectionLiveState) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: RunpodGpuSelectionLiveState) => callback(state)
      ipcRenderer.on(IPC.comfy.runpodGpuSelectionUpdated, listener)
      return () => ipcRenderer.removeListener(IPC.comfy.runpodGpuSelectionUpdated, listener)
    },
    previewRunpodStart: (podId: string) =>
      ipcRenderer.invoke(IPC.comfy.previewRunpodStart, podId) as Promise<RunpodStartPreview>,
    startRunpodPod: (request: RunpodStartPodRequest) =>
      ipcRenderer.invoke(IPC.comfy.startRunpodPod, request) as Promise<RunpodPodLifecycleState>,
    stopRunpodPod: (request: RunpodStopPodRequest) =>
      ipcRenderer.invoke(IPC.comfy.stopRunpodPod, request) as Promise<RunpodStopPodResult>,
    cleanupSupersededRunpodPods: (options?: { dryRun?: boolean; keepPodId?: string | null }) =>
      ipcRenderer.invoke(IPC.comfy.cleanupSupersededRunpodPods, options) as Promise<{
        dryRun: boolean
        candidates: Array<{ id: string; name: string; status: string }>
        terminated: Array<{ id: string; name: string }>
        failed: Array<{ id: string; name: string; error: string }>
        message: string
      }>,
    getRunpodLifecycle: () =>
      ipcRenderer.invoke(IPC.comfy.getRunpodLifecycle) as Promise<RunpodPodLifecycleState | null>,
    prepareComfyConnect: () =>
      ipcRenderer.invoke(IPC.comfy.prepareComfyConnect) as Promise<ComfyConnectPrepareResult>,
    confirmComfyConnect: (request: ComfyConnectConfirmRequest) =>
      ipcRenderer.invoke(IPC.comfy.confirmComfyConnect, request) as Promise<ComfyConnectConfirmResult>,
    confirmComfyGpuRecovery: (request: ComfyGpuRecoveryConfirmRequest) =>
      ipcRenderer.invoke(IPC.comfy.confirmComfyGpuRecovery, request) as Promise<ComfyConnectConfirmResult>,
    refreshComfyConnectStatus: () =>
      ipcRenderer.invoke(IPC.comfy.refreshComfyConnectStatus) as Promise<ComfyConnectRefreshResult>,
    prepareLipsyncControlledTest: (options?: { projectId?: string | null; refId?: string | null }) =>
      ipcRenderer.invoke(IPC.comfy.prepareLipsyncControlledTest, options) as Promise<LipsyncControlledTestPlan>,
    prepareGpuRecoveryValidation: (options?: { projectId?: string | null; refId?: string | null }) =>
      ipcRenderer.invoke(IPC.comfy.prepareGpuRecoveryValidation, options) as Promise<GpuRecoveryValidationBundle>,
    getLtxEnvironment: () =>
      ipcRenderer.invoke(IPC.comfy.getLtxEnvironment) as Promise<LtxEnvironmentPlan>,
    saveLtxEnvironment: (patch: Partial<LtxEnvironmentPlan>) =>
      ipcRenderer.invoke(IPC.comfy.saveLtxEnvironment, patch) as Promise<LtxEnvironmentPlan>,
    diagnoseLtxEnvironment: () =>
      ipcRenderer.invoke(IPC.comfy.diagnoseLtxEnvironment) as Promise<LtxEnvironmentPrepStatus>,
    exportLtxWorkflow: () =>
      ipcRenderer.invoke(IPC.comfy.exportLtxWorkflow) as Promise<ExportLtxWorkflowResult>,
    validateLtxPhase4: () =>
      ipcRenderer.invoke(IPC.comfy.validateLtxPhase4) as Promise<LtxPhase4ValidationStatus>,
    prepareLtxControlledValidation: () =>
      ipcRenderer.invoke(IPC.comfy.prepareLtxControlledValidation) as Promise<LtxControlledValidationPlan>,
    detectLtxEnvironment: (options?: { forceFullScan?: boolean }) =>
      ipcRenderer.invoke(IPC.comfy.detectLtxEnvironment, options) as Promise<LtxAutoDetectResult>,
    getSavedLtxDetection: () =>
      ipcRenderer.invoke(IPC.comfy.getSavedLtxDetection) as Promise<{
        detection: LtxAutoDetectResult | null
        savedAt: string | null
        inventoryVerifiedAt: string | null
      }>,
    bootstrapLtxEnvironment: (options?: { forceFullScan?: boolean }) =>
      ipcRenderer.invoke(IPC.comfy.bootstrapLtxEnvironment, options) as Promise<LtxDetectionBootResult>,
    getRunpodS3Status: () =>
      ipcRenderer.invoke(IPC.comfy.getRunpodS3Status) as Promise<{
        configured: boolean
        accessKeyPreview: string | null
      }>,
    saveRunpodS3Credentials: (creds: { accessKeyId: string; secretAccessKey: string } | null) =>
      ipcRenderer.invoke(IPC.comfy.saveRunpodS3Credentials, creds) as Promise<{
        configured: boolean
        accessKeyPreview: string | null
      }>,
    saveRunpodS3CredentialsAndBootstrap: (
      creds: { accessKeyId: string; secretAccessKey: string } | null,
    ) =>
      ipcRenderer.invoke(IPC.comfy.saveRunpodS3CredentialsAndBootstrap, creds) as Promise<{
        configured: boolean
        accessKeyPreview: string | null
        boot: LtxDetectionBootResult | null
      }>,
    start: (projectId: string | null, refIds?: string[] | null) =>
      ipcRenderer.invoke(IPC.comfy.start, projectId, refIds) as Promise<ComfyStartResult>,
    list: () => ipcRenderer.invoke(IPC.comfy.list) as Promise<ComfyBatchView[]>,
    latest: () => ipcRenderer.invoke(IPC.comfy.latest) as Promise<ComfyBatchView | null>,
    pause: (batchId: string) => ipcRenderer.invoke(IPC.comfy.pause, batchId) as Promise<ComfyBatchView | null>,
    resume: (batchId: string) => ipcRenderer.invoke(IPC.comfy.resume, batchId) as Promise<ComfyBatchView | null>,
    cancel: (batchId: string) => ipcRenderer.invoke(IPC.comfy.cancel, batchId) as Promise<ComfyBatchView | null>,
    retryFailed: (batchId: string) =>
      ipcRenderer.invoke(IPC.comfy.retryFailed, batchId) as Promise<ComfyBatchView | null>,
  },
  editor: {
    watermarkFolder: (projectId: string) => ipcRenderer.invoke(IPC.editor.watermarkFolder, projectId) as Promise<{folderPath:string|null;count:number}>,
    chooseWatermarkFolder: (projectId: string) => ipcRenderer.invoke(IPC.editor.chooseWatermarkFolder, projectId) as Promise<{folderPath:string|null;count:number}|null>,
    randomWatermark: (projectId:string, exclude?:string|null) => ipcRenderer.invoke(IPC.editor.randomWatermark,projectId,exclude) as Promise<string|null>,
    list: () => ipcRenderer.invoke(IPC.editor.list) as Promise<EditorProject[]>,
    get: (id: string) =>
      ipcRenderer.invoke(IPC.editor.get, id) as Promise<{ project: EditorProject; assets: EditorAsset[] } | null>,
    create: (input: { name: string; aspect: EditorAspect; channelId: string; musicProjectId?: string | null; musicTrackId?: string | null }) =>
      ipcRenderer.invoke(IPC.editor.create, input) as Promise<EditorProject>,
    update: (id: string, patch: EditorProjectPatch) =>
      ipcRenderer.invoke(IPC.editor.update, id, patch) as Promise<EditorProject | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.editor.remove, id) as Promise<boolean>,
    listAssets: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.listAssets, projectId) as Promise<EditorAsset[]>,
    importFiles: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.importFiles, projectId) as Promise<EditorImportResult>,
    addFiles: (projectId: string, paths: string[], origin?: EditorAssetOrigin) =>
      ipcRenderer.invoke(IPC.editor.addFiles, projectId, paths, origin) as Promise<EditorImportResult>,
    removeAsset: (assetId: string) => ipcRenderer.invoke(IPC.editor.removeAsset, assetId) as Promise<boolean>,
    setAssetOrigin: (assetId: string, origin: EditorAssetOrigin) =>
      ipcRenderer.invoke(IPC.editor.setAssetOrigin, assetId, origin) as Promise<EditorAsset | null>,
    waveform: (assetId: string) =>
      ipcRenderer.invoke(IPC.editor.waveform, assetId) as Promise<EditorWaveform | null>,
    musicGrid: (projectId: string, timeline: Pick<import('../shared/editor/types').EditorTimeline, 'tracks' | 'clips'>) =>
      ipcRenderer.invoke(IPC.editor.musicGrid, projectId, timeline) as Promise<import('../shared/editor/musicGrid').EditorMusicGrid | null>,
    transcribeAsset: (assetId: string, language?: MusicCaptionLanguage) =>
      ipcRenderer.invoke(IPC.editor.transcribeAsset, assetId, language) as Promise<
        Array<{ start: number; end: number; text: string }>
      >,
    listLipsync: () => ipcRenderer.invoke(IPC.editor.listLipsync) as Promise<EditorLipsyncGroup[]>,
    alignToMusic: (projectId: string, assetIds: string[], preferredAudioAssetId?: string | null) =>
      ipcRenderer.invoke(IPC.editor.alignToMusic, projectId, assetIds, preferredAudioAssetId) as Promise<EditorAudioAlignResult>,
    export: (request: EditorExportRequest) =>
      ipcRenderer.invoke(IPC.editor.export, request) as Promise<string | null>,
    exportClips: (request: EditorExportClipsRequest) =>
      ipcRenderer.invoke(IPC.editor.exportClips, request) as Promise<EditorExportClipsResult | null>,
    makeShort: (request: EditorMakeShortRequest) =>
      ipcRenderer.invoke(IPC.editor.makeShort, request) as Promise<EditorMakeShortResult>,
    directShorts: (request: EditorDirectShortsRequest) =>
      ipcRenderer.invoke(IPC.editor.directShorts, request) as Promise<DirectShortsResult>,
    songLanguage: (projectId: string, choice?: string) =>
      ipcRenderer.invoke(IPC.editor.songLanguage, projectId, choice) as Promise<import('../shared/editor/types').EditorSongLanguage>,
    approveShort: (previewId: string) =>
      ipcRenderer.invoke(IPC.editor.approveShort, previewId) as Promise<EditorMakeShortResult>,
    discardShort: (previewId: string) => ipcRenderer.invoke(IPC.editor.discardShort, previewId) as Promise<void>,
    ensurePublicationProject: (projectId: string, channelId?: string | null) =>
      ipcRenderer.invoke(IPC.editor.ensurePublicationProject, projectId, channelId) as Promise<{
        editorProject: EditorProject
        musicProject: Project
        createdMusicProject: boolean
      }>,
    restoreAiOriginal: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.restoreAiOriginal, projectId) as Promise<EditorProject | null>,
    upgradeFramesToVideos: (projectId: string, timelineOverride?: EditorTimeline) =>
      ipcRenderer.invoke(
        IPC.editor.upgradeFramesToVideos,
        projectId,
        timelineOverride,
      ) as Promise<EditorUpgradeFramesResult | null>,
    runAiDirector: (request: EditorAiDirectorRequest) =>
      ipcRenderer.invoke(IPC.editor.runAiDirector, request) as Promise<EditorAiDirectorResult>,
    getEditorConversation: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.getEditorConversation, projectId) as Promise<
        import('../shared/editor/editorConversation').EditorConversation
      >,
    clearEditorConversation: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.clearEditorConversation, projectId) as Promise<
        import('../shared/editor/editorConversation').EditorConversation
      >,
    generateVisualsFromChat: (request: { projectId: string; userText: string; liveDispatch?: boolean }) =>
      ipcRenderer.invoke(IPC.editor.generateVisualsFromChat, request) as Promise<
        import('../main/services/editor/ChatFlowVisualGenerator').ChatFlowDispatchResult
      >,
    createCreativeExtension: (request: { editorProjectId: string; request: import('../main/services/editor/ChatCreativeExtensionGenerator').CreativeExtensionRequest }) =>
      ipcRenderer.invoke(IPC.editor.createCreativeExtension, request) as Promise<
        import('../main/services/editor/ChatCreativeExtensionGenerator').CreativeExtensionResult
      >,
    reviewTimelineFromChat: (request: { projectId: string; userText: string; applyCorrections?: boolean }) =>
      ipcRenderer.invoke(IPC.editor.reviewTimelineFromChat, request) as Promise<
        import('../main/services/editor/ChatReviewEngine').ChatReviewResult
      >,
    sendChatMessage: (request: { projectId: string; userText: string; applyCorrections?: boolean; model?: string | null }) =>
      ipcRenderer.invoke(IPC.editor.sendChatMessage, request) as Promise<
        import('../main/services/editor/EditorAiDirectorService').ChatSendResult
      >,
    startChatTurn: (request: import('../shared/editor/editorChatTurn').ChatTurnStartRequest) =>
      ipcRenderer.invoke(IPC.editor.startChatTurn, request) as Promise<
        import('../shared/editor/editorChatTurn').ChatTurnStartResult
      >,
    cancelChatTurn: (input: { projectId?: string; turnId?: string }) =>
      ipcRenderer.invoke(IPC.editor.cancelChatTurn, input) as Promise<{ ok: boolean }>,
    getActiveChatTurn: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.getActiveChatTurn, projectId) as Promise<
        import('../shared/editor/editorChatTurn').ActiveChatTurnSnapshot | null
      >,
    onChatTurnEvent: (callback: (event: import('../shared/editor/editorChatTurn').ChatTurnEvent) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: import('../shared/editor/editorChatTurn').ChatTurnEvent) =>
        callback(data)
      ipcRenderer.on(IPC.editor.chatTurnEvent, listener)
      return () => {
        ipcRenderer.removeListener(IPC.editor.chatTurnEvent, listener)
      }
    },
    runOpenCreativeDirector: (request: {
      projectId: string
      timeline?: EditorTimeline
      provider: EditorAiDirectorRequest['provider']
      autonomyMode: EditorAiDirectorRequest['autonomyMode']
      instruction?: string
      model?: string | null
      applyImmediately?: boolean
      permissions?: Record<string, unknown>
    }) =>
      ipcRenderer.invoke(IPC.editor.runOpenCreativeDirector, request) as Promise<{
        ok: boolean
        silentSwitchBlocked: boolean
        session: import('../shared/creativeEngine/sessionContracts').CreativeDirectorSessionSnapshot | null
        appliedToProject: boolean
        error: string | null
      }>,
    startOpenCreativeDirectorSession: (request: {
      projectId: string
      timeline?: EditorTimeline
      provider: EditorAiDirectorRequest['provider']
      autonomyMode: EditorAiDirectorRequest['autonomyMode']
      instruction?: string
      model?: string | null
      applyImmediately?: boolean
      permissions?: Record<string, unknown>
      idempotencyKey?: string | null
      timeoutMs?: number
      resumeSessionId?: string | null
    }) =>
      ipcRenderer.invoke(IPC.editor.startOpenCreativeDirectorSession, request) as Promise<{
        ok: boolean
        errorCode?: 'EDITOR_SESSION_ALREADY_ACTIVE' | 'INVALID_REQUEST' | 'START_FAILED'
        reattached: boolean
        session: import('../shared/creativeEngine/sessionContracts').SupervisedDirectorSessionState | null
        error: string | null
      }>,
    getSupervisedDirectorSession: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.getSupervisedDirectorSession, projectId) as Promise<
        import('../shared/creativeEngine/sessionContracts').SupervisedDirectorSessionState | null
      >,
    listActiveDirectorSessions: () =>
      ipcRenderer.invoke(IPC.editor.listActiveDirectorSessions) as Promise<
        import('../shared/creativeEngine/sessionContracts').SupervisedDirectorSessionState[]
      >,
    pauseDirectorSession: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.pauseDirectorSession, projectId) as Promise<{
        ok: boolean
        session: import('../shared/creativeEngine/sessionContracts').SupervisedDirectorSessionState | null
        error: string | null
      }>,
    resumeDirectorSession: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.resumeDirectorSession, projectId) as Promise<{
        ok: boolean
        errorCode?: 'EDITOR_SESSION_ALREADY_ACTIVE' | 'INVALID_REQUEST' | 'START_FAILED'
        reattached: boolean
        session: import('../shared/creativeEngine/sessionContracts').SupervisedDirectorSessionState | null
        error: string | null
      }>,
    cancelDirectorSession: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.cancelDirectorSession, projectId) as Promise<{
        ok: boolean
        session: import('../shared/creativeEngine/sessionContracts').SupervisedDirectorSessionState | null
        error: string | null
      }>,
    getCreativeToolkit: () =>
      ipcRenderer.invoke(IPC.editor.getCreativeToolkit) as Promise<
        import('../shared/creativeEngine/capabilityRegistry').CreativeToolkitSnapshot
      >,
    getCreativeSession: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.getCreativeSession, projectId) as Promise<
        import('../shared/creativeEngine/sessionContracts').CreativeDirectorSessionSnapshot | null
      >,
    getAtlasFlowPlan: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.getAtlasFlowPlan, projectId) as Promise<import('../shared/editor/editorChatTurn').EditorAtlasFlowPlanSummary | null>,
    getCinematicExpansionSession: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.getCinematicExpansionSession, projectId) as Promise<
        import('../shared/creativeEngine/cinematicExpansion').CinematicExpansionSessionState | null
      >,
    controlCinematicExpansion: (input: {
      sessionId: string
      action: 'pause' | 'resume' | 'cancel' | 'reconcile'
    }) =>
      ipcRenderer.invoke(IPC.editor.controlCinematicExpansion, input) as Promise<{
        ok: boolean
        session: import('../shared/creativeEngine/cinematicExpansion').CinematicExpansionSessionState | null
        error?: string
      }>,
    getCreativeFreedom: (projectId: string) =>
      ipcRenderer.invoke(IPC.editor.getCreativeFreedom, projectId) as Promise<
        import('../shared/creativeEngine/sessionContracts').ProductionCreativeFreedomPermissions
      >,
    updateCreativeFreedom: (
      projectId: string,
      permissions: Partial<import('../shared/creativeEngine/sessionContracts').ProductionCreativeFreedomPermissions>,
    ) =>
      ipcRenderer.invoke(IPC.editor.updateCreativeFreedom, projectId, permissions) as Promise<
        import('../shared/creativeEngine/sessionContracts').ProductionCreativeFreedomPermissions
      >,
    /** Caminho real de um arquivo arrastado do Explorer (File.path não existe mais no Electron 32+). */
    pathForFile: (file: File) => webUtils.getPathForFile(file),
    onAssetChanged: (callback: (asset: EditorAsset) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: EditorAsset) => callback(data)
      ipcRenderer.on(IPC.editor.assetChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.editor.assetChanged, listener)
      }
    },
    onExportProgress: (callback: (event: EditorExportProgress) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: EditorExportProgress) => callback(data)
      ipcRenderer.on(IPC.editor.exportProgress, listener)
      return () => {
        ipcRenderer.removeListener(IPC.editor.exportProgress, listener)
      }
    },
    onProjectChanged: (callback: (event: EditorProjectChangedEvent) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: EditorProjectChangedEvent) => callback(data)
      ipcRenderer.on(IPC.editor.projectChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.editor.projectChanged, listener)
      }
    },
    onDirectorSessionChanged: (
      callback: (
        state: import('../shared/creativeEngine/sessionContracts').SupervisedDirectorSessionState,
      ) => void,
    ) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        data: import('../shared/creativeEngine/sessionContracts').SupervisedDirectorSessionState,
      ) => callback(data)
      ipcRenderer.on(IPC.editor.directorSessionChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.editor.directorSessionChanged, listener)
      }
    },
  },
  ideas: {
    list: () => ipcRenderer.invoke(IPC.ideas.list) as Promise<IdeaItem[]>,
    add: (input: {
      url: string
      note?: string
      kind?: IdeaKind
      channelId?: string | null
      channelName?: string | null
    }) => ipcRenderer.invoke(IPC.ideas.add, input) as Promise<IdeaItem>,
    update: (input: {
      id: string
      note?: string
      kind?: IdeaKind
      channelId?: string | null
      channelName?: string | null
    }) => ipcRenderer.invoke(IPC.ideas.update, input) as Promise<IdeaItem | null>,
    remove: (id: string) => ipcRenderer.invoke(IPC.ideas.remove, id) as Promise<boolean>,
  },
  system: {
    copyText: (text: string) => ipcRenderer.invoke(IPC.system.copyText, text) as Promise<boolean>,
    readText: () => ipcRenderer.invoke(IPC.system.readText) as Promise<string>,
    openPath: (targetPath: string) =>
      ipcRenderer.invoke(IPC.system.openPath, targetPath) as Promise<boolean>,
    getDatabaseBackupStatus: () =>
      ipcRenderer.invoke(IPC.system.getDatabaseBackupStatus) as Promise<import('../shared/types').DatabaseBackupStatus>,
    createDatabaseBackup: () =>
      ipcRenderer.invoke(IPC.system.createDatabaseBackup) as Promise<import('../shared/types').DatabaseBackupStatus>,
    getBuildInfo: () =>
      ipcRenderer.invoke(IPC.system.getBuildInfo) as Promise<import('../shared/types').AtlasRuntimeBuildInfo>,
    listProcesses: () =>
      ipcRenderer.invoke(IPC.system.listProcesses) as Promise<InternalProcessSnapshot>,
    cancelProcess: (processId: string) =>
      ipcRenderer.invoke(IPC.system.cancelProcess, processId) as Promise<boolean>,
    clearProcessHistory: () =>
      ipcRenderer.invoke(IPC.system.clearProcessHistory) as Promise<InternalProcessSnapshot>,
    onProcessesUpdated: (callback: (snapshot: InternalProcessSnapshot) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: InternalProcessSnapshot) => callback(data)
      ipcRenderer.on(IPC.system.processesUpdated, listener)
      return () => {
        ipcRenderer.removeListener(IPC.system.processesUpdated, listener)
      }
    },
  },
  updates: {
    status: () => ipcRenderer.invoke(IPC.updates.status) as Promise<AppUpdateStatus>,
    check: () => ipcRenderer.invoke(IPC.updates.check) as Promise<AppUpdateStatus>,
    download: () => ipcRenderer.invoke(IPC.updates.download) as Promise<AppUpdateStatus>,
    install: () => ipcRenderer.invoke(IPC.updates.install) as Promise<AppUpdateStatus>,
    onChanged: (callback: (status: AppUpdateStatus) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: AppUpdateStatus) => callback(data)
      ipcRenderer.on(IPC.updates.changed, listener)
      return () => {
        ipcRenderer.removeListener(IPC.updates.changed, listener)
      }
    },
  },
  flowStudio: {
    getStatus: () => ipcRenderer.invoke(IPC.flowStudio.getStatus) as Promise<FlowBridgeStatus>,
    regenerateToken: () => ipcRenderer.invoke(IPC.flowStudio.regenerateToken) as Promise<FlowBridgeStatus>,
    setActiveProject: (projectId: string | null) =>
      ipcRenderer.invoke(IPC.flowStudio.setActiveProject, projectId) as Promise<FlowProjectSnapshot | null>,
    getSnapshot: (projectId?: string | null) =>
      ipcRenderer.invoke(IPC.flowStudio.getSnapshot, projectId) as Promise<FlowProjectSnapshot | null>,
    updateQueueOptions: (input: { concurrency?: number; dispatchDelayMs?: number }) =>
      ipcRenderer.invoke(IPC.flowStudio.updateQueueOptions, input) as Promise<FlowProjectSnapshot | null>,
    upsertTag: (input: { projectId: string; name: string; alias?: string; imagePaths?: string[] }) =>
      ipcRenderer.invoke(IPC.flowStudio.upsertTag, input) as Promise<FlowProjectSnapshot | null>,
    removeTag: (input: { projectId: string; tagId: string }) =>
      ipcRenderer.invoke(IPC.flowStudio.removeTag, input) as Promise<FlowProjectSnapshot | null>,
    setTagOnAllScenes: (input: { projectId: string; tagName: string; enabled: boolean }) =>
      ipcRenderer.invoke(IPC.flowStudio.setTagOnAllScenes, input) as Promise<FlowProjectSnapshot | null>,
    copyTagsFromProject: (input: { sourceProjectId: string; targetProjectId: string }) =>
      ipcRenderer.invoke(IPC.flowStudio.copyTagsFromProject, input) as Promise<FlowProjectSnapshot | null>,
    syncFolder: (projectId: string) =>
      ipcRenderer.invoke(IPC.flowStudio.syncFolder, projectId) as Promise<FlowProjectSnapshot | null>,
    setFolderAutoApproval: (input: { projectId: string; enabled: boolean }) =>
      ipcRenderer.invoke(IPC.flowStudio.setFolderAutoApproval, input) as Promise<FlowProjectSnapshot | null>,
    importPrompts: (input: { projectId: string; entries: Array<{ number: number; text: string }> }) =>
      ipcRenderer.invoke(IPC.flowStudio.importPrompts, input) as Promise<FlowProjectSnapshot | null>,
    updateScene: (input: {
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
    }) => ipcRenderer.invoke(IPC.flowStudio.updateScene, input) as Promise<FlowProjectSnapshot | null>,
    resetStatuses: (input: { projectId: string; onlyErrors?: boolean }) =>
      ipcRenderer.invoke(IPC.flowStudio.resetStatuses, input) as Promise<FlowProjectSnapshot | null>,
    clearScenes: (projectId: string) =>
      ipcRenderer.invoke(IPC.flowStudio.clearScenes, projectId) as Promise<FlowProjectSnapshot | null>,
    sendCommand: (command: FlowBridgeCommand) =>
      ipcRenderer.invoke(IPC.flowStudio.sendCommand, command) as Promise<boolean>,
    openExtensionFolder: () =>
      ipcRenderer.invoke(IPC.flowStudio.openExtensionFolder) as Promise<string>,
    onStatusChanged: (callback: (status: FlowBridgeStatus) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: FlowBridgeStatus) => callback(data)
      ipcRenderer.on(IPC.flowStudio.statusChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.flowStudio.statusChanged, listener)
      }
    },
    onSnapshotChanged: (callback: (snapshot: FlowProjectSnapshot) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: FlowProjectSnapshot) => callback(data)
      ipcRenderer.on(IPC.flowStudio.snapshotChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.flowStudio.snapshotChanged, listener)
      }
    },
    onDownloadIngested: (callback: (result: FlowDownloadIngestResult) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: FlowDownloadIngestResult) => callback(data)
      ipcRenderer.on(IPC.flowStudio.downloadIngested, listener)
      return () => {
        ipcRenderer.removeListener(IPC.flowStudio.downloadIngested, listener)
      }
    },
  },
  flowVideo: {
    getMusicPlan: (projectId: string, trackId: string) => ipcRenderer.invoke(IPC.flowVideo.getMusicPlan, projectId, trackId) as Promise<FlowMusicSnapshot>,
    analyzeMusic: (input: FlowMusicRequest) => ipcRenderer.invoke(IPC.flowVideo.analyzeMusic, input) as Promise<FlowMusicPlan>,
    exportMusicCuts: (projectId: string, trackId: string, planId: string) => ipcRenderer.invoke(IPC.flowVideo.exportMusicCuts, projectId, trackId, planId) as Promise<string>,
    getWorkspace: (input: { projectId: string; activeBatchId?: string | null }) =>
      ipcRenderer.invoke(IPC.flowVideo.getWorkspace, input) as Promise<FlowVideoWorkspaceSnapshot | null>,
    getCapabilities: (providerId?: string, options?: { forceRefresh?: boolean }) =>
      ipcRenderer.invoke(IPC.flowVideo.getCapabilities, providerId, options) as Promise<FlowProviderCapabilities>,
    getProviderConfig: () =>
      ipcRenderer.invoke(IPC.flowVideo.getProviderConfig) as Promise<FlowProviderConfigSummary>,
    updateProviderConfig: (patch: {
      activeProviderId?: FlowProviderId
      mcpCommand?: string
      mcpArgs?: string[]
      localHttpUrl?: string
      flowpilotHttpUrl?: string
      authToken?: string | null
      autoStartFlowPilot?: boolean
      flowpilotInstallDir?: string | null
    }) =>
      ipcRenderer.invoke(IPC.flowVideo.updateProviderConfig, patch) as Promise<{
        config: FlowProviderConfigSummary
        capabilities: FlowProviderCapabilities
      }>,
    startFlowPilot: () =>
      ipcRenderer.invoke(IPC.flowVideo.startFlowPilot) as Promise<FlowPilotStartResult>,
    stopFlowPilot: () =>
      ipcRenderer.invoke(IPC.flowVideo.stopFlowPilot) as Promise<{
        stopped: boolean
        wasRunning: boolean
        error?: string
        capabilities: FlowProviderCapabilities
      }>,
    openFlowLogin: () =>
      ipcRenderer.invoke(IPC.flowVideo.openFlowLogin) as Promise<FlowPilotLoginResult>,
    runDoctor: () => ipcRenderer.invoke(IPC.flowVideo.runDoctor) as Promise<FlowPilotDoctorReport>,
    runSelftest: () => ipcRenderer.invoke(IPC.flowVideo.runSelftest) as Promise<FlowPilotSelftestReport>,
    listFlowProjects: () =>
      ipcRenderer.invoke(IPC.flowVideo.listFlowProjects) as Promise<FlowPilotProjectSummary[]>,
    getCredits: (readFlowBalance?: boolean) =>
      ipcRenderer.invoke(IPC.flowVideo.getCredits, readFlowBalance) as Promise<FlowPilotCreditsSummary | null>,
    listProjectMedia: (input: { flowProjectId: string; limit?: number }) =>
      ipcRenderer.invoke(IPC.flowVideo.listProjectMedia, input) as Promise<FlowPilotMediaItem[]>,
    downloadExistingMedia: (input: {
      projectId: string
      batchId: string
      sceneNumber: number
      mediaId: string
      flowProjectId?: string
      upscale?: 'original' | '1080p' | '4k'
    }) =>
      ipcRenderer.invoke(IPC.flowVideo.downloadExistingMedia, input) as Promise<{
        filePath: string
        mimeType: string
        fileSize: number
      }>,
    importReferenceFolder: (projectId: string) =>
      ipcRenderer.invoke(IPC.flowVideo.importReferenceFolder, projectId) as Promise<{
        images: FlowProjectImageItem[]; imported: number; alreadyRegistered: number; snapshot: FlowProjectSnapshot | null
      } | null>,
    registerGeneratedReference: (input: { projectId: string; assetId: string }) =>
      ipcRenderer.invoke(IPC.flowVideo.registerGeneratedReference, input) as Promise<FlowProjectImageItem>,
    syncImages: (projectId: string) =>
      ipcRenderer.invoke(IPC.flowVideo.syncImages, projectId) as Promise<FlowProjectImageItem[]>,
    updateImageMeta: (input: {
      imageId: string
      patch: {
        name?: string
        type?: FlowImageRefType
        approvalStatus?: FlowImageApprovalStatus
        reusable?: boolean
        tagKey?: string | null
        uploadRightsConsented?: boolean
      }
    }) => ipcRenderer.invoke(IPC.flowVideo.updateImageMeta, input) as Promise<FlowProjectImageItem | null>,
    createBatch: (input: {
      projectId: string
      title?: string
      mode?: FlowVideoBatchMode
      approvalPolicy?: FlowVideoApprovalPolicy
      batchWaitPolicy?: FlowVideoBatchWaitPolicy
      concurrency?: number
      flowProjectMode?: FlowVideoBatchFlowProjectMode
      flowProjectId?: string | null
      flowProjectTitle?: string | null
    }) => ipcRenderer.invoke(IPC.flowVideo.createBatch, input) as Promise<FlowVideoBatch>,
    updateBatch: (input: {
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
    }) => ipcRenderer.invoke(IPC.flowVideo.updateBatch, input) as Promise<FlowVideoBatch | null>,
    importScenes: (input: {
      batchId: string
      entries: FlowBatchImportEntry[]
      replaceExisting?: boolean
      preserveSceneNumbers?: boolean
      surface?: FlowSceneSurface
    }) => ipcRenderer.invoke(IPC.flowVideo.importScenes, input) as Promise<FlowVideoBatch | null>,
    addScene: (input: {
      batchId: string
      mode?: FlowVideoSceneMode
      surface?: FlowSceneSurface
      imagePrompt?: string
      motionPrompt?: string
      videoPrompt?: string
      useApprovedImageId?: string | null
      refOverrides?: FlowRefScopeOverride
      settings?: Partial<FlowVideoGenerationSettings>
    }) => ipcRenderer.invoke(IPC.flowVideo.addScene, input) as Promise<FlowVideoBatch | null>,
    updateScene: (input: {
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
    }) => ipcRenderer.invoke(IPC.flowVideo.updateScene, input) as Promise<FlowVideoScene | null>,
    duplicateScene: (sceneId: string, surface?: FlowSceneSurface) =>
      ipcRenderer.invoke(IPC.flowVideo.duplicateScene, sceneId, surface) as Promise<FlowVideoBatch | null>,
    reorderScenes: (input: { batchId: string; orderedSceneIds: string[]; surface?: FlowSceneSurface }) =>
      ipcRenderer.invoke(IPC.flowVideo.reorderScenes, input) as Promise<FlowVideoBatch | null>,
    removeScenes: (input: { batchId: string; sceneIds: string[] }) =>
      ipcRenderer.invoke(IPC.flowVideo.removeScenes, input) as Promise<FlowVideoBatch | null>,
    startBatch: (input: { batchId: string; onlySceneIds?: string[]; confirmedPaidRun?: boolean; bulk?: boolean }) =>
      ipcRenderer.invoke(IPC.flowVideo.startBatch, input) as Promise<FlowVideoBatch>,
    pauseBatch: (batchId: string, sceneIds?: string[]) =>
      ipcRenderer.invoke(IPC.flowVideo.pauseBatch, batchId, sceneIds) as Promise<FlowVideoBatch | null>,
    resumeBatch: (batchId: string, sceneIds?: string[]) =>
      ipcRenderer.invoke(IPC.flowVideo.resumeBatch, batchId, sceneIds) as Promise<FlowVideoBatch | null>,
    cancelPendingOrActive: (input: { batchId: string; sceneIds?: string[] }) =>
      ipcRenderer.invoke(IPC.flowVideo.cancelPendingOrActive, input) as Promise<FlowVideoBatch | null>,
    retryFailed: (input: { batchId: string; confirmedPaidRun?: boolean }) =>
      ipcRenderer.invoke(IPC.flowVideo.retryFailed, input) as Promise<FlowVideoBatch | null>,
    regenerateScene: (input: {
      sceneId: string
      target: 'auto' | 'image' | 'video'
      confirmedPaidRun?: boolean
    }) => ipcRenderer.invoke(IPC.flowVideo.regenerateScene, input) as Promise<FlowVideoBatch | null>,
    approveSceneImage: (input: { sceneId: string; assetId: string }) =>
      ipcRenderer.invoke(IPC.flowVideo.approveSceneImage, input) as Promise<FlowVideoBatch | null>,
    rejectSceneImage: (input: { sceneId: string; assetId: string }) =>
      ipcRenderer.invoke(IPC.flowVideo.rejectSceneImage, input) as Promise<FlowVideoBatch | null>,
    selectSceneVideoVersion: (input: { sceneId: string; assetId: string }) =>
      ipcRenderer.invoke(IPC.flowVideo.selectSceneVideoVersion, input) as Promise<FlowVideoBatch | null>,
    confirmReconciliation: (input: { sceneId: string; confirmedPaidRun?: boolean }) =>
      ipcRenderer.invoke(IPC.flowVideo.confirmReconciliation, input) as Promise<FlowVideoBatch | null>,
    getDownloadOptions: (input: { assetIds: string[]; declaredPlan?: import('../shared/flowAssetDownload').FlowDeclaredPlan | null }) =>
      ipcRenderer.invoke(IPC.flowVideo.getDownloadOptions, input) as Promise<FlowProjectDownloadOptions>,
    downloadProjectAssets: (input: FlowProjectDownloadRequest) =>
      ipcRenderer.invoke(IPC.flowVideo.downloadProjectAssets, input) as Promise<FlowProjectDownloadResult>,
    enqueueProjectDownloads: (input: FlowQueuedDownloadRequest) =>
      ipcRenderer.invoke(IPC.flowVideo.enqueueProjectDownloads, input) as Promise<FlowDownloadEnqueueResult>,
    listDownloadTasks: (projectId: string) =>
      ipcRenderer.invoke(IPC.flowVideo.listDownloadTasks, projectId) as Promise<FlowDownloadTask[]>,
    exportAsset: (input: { assetId: string; targetFolder?: string }) =>
      ipcRenderer.invoke(IPC.flowVideo.exportAsset, input) as Promise<string | null>,
    exportBatch: (input: { batchId: string; targetFolder?: string; includeMetadata?: boolean }) =>
      ipcRenderer.invoke(IPC.flowVideo.exportBatch, input) as Promise<{ exportedFiles: string[] } | null>,
    listProjectSummaries: () =>
      ipcRenderer.invoke(IPC.flowVideo.listProjectSummaries) as Promise<FlowProjectCardSummary[]>,
    getDefaultProjectRoot: () =>
      ipcRenderer.invoke(IPC.flowVideo.getDefaultProjectRoot) as Promise<string>,
    createFlowProject: (input: {
      name: string
      autoApproveFolderReferences?: boolean
      projectFolderPath?: string | null
      useDefaultRoot?: boolean
      flowProjectMode?: FlowVideoBatchFlowProjectMode
      flowProjectId?: string | null
      flowProjectTitle?: string | null
    }) => ipcRenderer.invoke(IPC.flowVideo.createFlowProject, input) as Promise<Project>,
    duplicateFlowProject: (projectId: string) =>
      ipcRenderer.invoke(IPC.flowVideo.duplicateFlowProject, projectId) as Promise<Project | null>,
    softDeleteScene: (sceneId: string) =>
      ipcRenderer.invoke(IPC.flowVideo.softDeleteScene, sceneId) as Promise<FlowVideoWorkspaceSnapshot | null>,
    restoreScene: (sceneId: string) =>
      ipcRenderer.invoke(IPC.flowVideo.restoreScene, sceneId) as Promise<FlowVideoWorkspaceSnapshot | null>,
    purgeScene: (input: { projectId: string; sceneId: string }) =>
      ipcRenderer.invoke(IPC.flowVideo.purgeScene, input) as Promise<FlowVideoWorkspaceSnapshot | null>,
    softDeleteAsset: (assetId: string) =>
      ipcRenderer.invoke(IPC.flowVideo.softDeleteAsset, assetId) as Promise<FlowVideoWorkspaceSnapshot | null>,
    restoreAsset: (assetId: string) =>
      ipcRenderer.invoke(IPC.flowVideo.restoreAsset, assetId) as Promise<FlowVideoWorkspaceSnapshot | null>,
    purgeAsset: (input: { projectId: string; assetId: string }) =>
      ipcRenderer.invoke(IPC.flowVideo.purgeAsset, input) as Promise<FlowVideoWorkspaceSnapshot | null>,
    onWorkspaceChanged: (callback: (snapshot: FlowVideoWorkspaceSnapshot) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: FlowVideoWorkspaceSnapshot) => callback(data)
      ipcRenderer.on(IPC.flowVideo.workspaceChanged, listener)
      return () => {
        ipcRenderer.removeListener(IPC.flowVideo.workspaceChanged, listener)
      }
    },
  },
  aiStudio: {
    listHub: () => ipcRenderer.invoke(IPC.aiStudio.listHub) as Promise<AiStudioIpcHubData>,
    createRun: (input: AiStudioIpcCreateRunInput) =>
      ipcRenderer.invoke(IPC.aiStudio.createRun, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    validateDestinationFolder: (input: { folderPath: string; audioFilePath?: string | null }) =>
      ipcRenderer.invoke(
        IPC.aiStudio.validateDestinationFolder,
        input,
      ) as Promise<AiStudioDestinationFolderValidation>,
    getWorkspace: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.getWorkspace, runId) as Promise<AiStudioIpcWorkspaceSnapshot>,
    syncWorkspace: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.syncWorkspace, runId) as Promise<AiStudioIpcWorkspaceSnapshot>,
    runMusicAnalysis: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.runMusicAnalysis, runId) as Promise<{
        analysis: unknown
        alignment: unknown
        cutPlan: unknown
        researchCount: number
        conceptsCount: number
        snapshot: AiStudioIpcWorkspaceSnapshot
      }>,
    confirmMusicStructure: (input: {
      runId: string
      expectedRevision: string
      edits: import('../shared/musicAnalysis').MusicStructureEdit[]
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.confirmMusicStructure, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    generateCreativeConcepts: (input: {
      runId: string
      forceRegenerate?: boolean
      userCreativeNotes?: string
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.generateCreativeConcepts, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    updateCaptionCue: (input: {
      runId: string
      cueIndex: number
      start?: number
      end?: number
      text?: string
    }) => ipcRenderer.invoke(IPC.aiStudio.updateCaptionCue, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    exportCaptions: (input: { runId: string; format: 'srt' | 'json' }) =>
      ipcRenderer.invoke(IPC.aiStudio.exportCaptions, input) as Promise<{
        format: 'srt' | 'json'
        absolutePath: string
        relativePath: string
        sha256: string
        content: string
      }>,
    approveConcept: (input: {
      runId: string
      conceptId: string
      humanNote: string
      confirmCascadeInvalidation?: boolean
      autoStartArtDirection?: boolean
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.approveConcept, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    generateCoverageMap: (input: { runId: string; forceRegenerate?: boolean }) =>
      ipcRenderer.invoke(IPC.aiStudio.generateCoverageMap, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    updateCoverageMap: (input: {
      runId: string
      patch: import('../shared/aiStudio/coverageMap').CoverageMapEditPatch
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.updateCoverageMap, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    runArtDirection: (input: {
      runId: string
      forceRegenerate?: boolean
      userCreativeNotes?: string
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.runArtDirection, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    updateVisualBible: (input: {
      runId: string
      patch: import('../shared/aiStudio/visualBible').VisualBibleEditPatch
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.updateVisualBible, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    planStoryboard: (input: { runId: string; forceRegenerate?: boolean }) =>
      ipcRenderer.invoke(IPC.aiStudio.planStoryboard, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    updateReferencePrompt: (input: { runId: string; referenceId: string; plannedPrompt: string }) =>
      ipcRenderer.invoke(IPC.aiStudio.updateReferencePrompt, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    startReferenceBatch: (input: {
      runId: string
      approvalMode?: 'guided' | 'autonomous'
      maxRetriesPerRef?: number
      authorizationId?: string
    }) => ipcRenderer.invoke(IPC.aiStudio.startReferenceBatch, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    pauseReferenceBatch: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.pauseReferenceBatch, { runId }) as Promise<AiStudioIpcWorkspaceSnapshot>,
    resumeReferenceBatch: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.resumeReferenceBatch, { runId }) as Promise<AiStudioIpcWorkspaceSnapshot>,
    cancelReferenceBatch: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.cancelReferenceBatch, { runId }) as Promise<AiStudioIpcWorkspaceSnapshot>,
    startSceneFrameBatch: (input: {
      runId: string
      approvalMode?: 'guided' | 'autonomous'
      maxRetriesPerScene?: number
      scope?: 'all_scenes' | 'broll_only'
      autoChainBrollVideos?: boolean
      brollDownloadQuality?: 'original' | '1080p' | '4k'
    }) => ipcRenderer.invoke(IPC.aiStudio.startSceneFrameBatch, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    pauseSceneFrameBatch: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.pauseSceneFrameBatch, { runId }) as Promise<AiStudioIpcWorkspaceSnapshot>,
    resumeSceneFrameBatch: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.resumeSceneFrameBatch, { runId }) as Promise<AiStudioIpcWorkspaceSnapshot>,
    cancelSceneFrameBatch: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.cancelSceneFrameBatch, { runId }) as Promise<AiStudioIpcWorkspaceSnapshot>,
    approveAndLockReference: (input: {
      runId: string
      referenceId: string
      humanNote: string
      approvalMode?: 'approved' | 'approved_with_aesthetic_caveats'
      aestheticCaveats?: string[]
      allowRevisionOverride?: boolean
      selectiveVisualBiblePatch?: import('../shared/aiStudio/visualBible').VisualBibleEditPatch
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.approveAndLockReference, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    restoreReferenceVersion: (input: {
      runId: string
      referenceId: string
      targetVersion: number
      reason?: string
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.restoreReferenceVersion, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    rejectReference: (input: { runId: string; referenceId: string; reason: string }) =>
      ipcRenderer.invoke(IPC.aiStudio.rejectReference, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    importManualReference: (input: { runId: string; referenceId: string; sourceFilePath: string }) =>
      ipcRenderer.invoke(IPC.aiStudio.importManualReference, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    updateScenePrompt: (input: {
      runId: string
      sceneNumber: number
      flowPrompt?: string
      ltxPrompt?: string
      veoPrompt?: string
    }) => ipcRenderer.invoke(IPC.aiStudio.updateScenePrompt, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    validateRunPrompts: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.validateRunPrompts, runId) as Promise<{
        valid: boolean
        issues: Array<{ sceneNumber: number; severity: string; code: string; message: string }>
      }>,
    getManualFlowKit: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.getManualFlowKit, { runId }) as Promise<
        import('../shared/aiStudio/manualFlowKit').ManualFlowKit
      >,
    exportManualFlowKit: (input: { runId: string; folderPath?: string | null }) =>
      ipcRenderer.invoke(IPC.aiStudio.exportManualFlowKit, input) as Promise<
        import('../shared/aiStudio/manualFlowKit').ManualFlowKitExportResult
      >,
    importManualSceneAsset: (input: {
      runId: string
      sceneNumber: number
      assetRole: 'frame_image' | 'lipsync_video' | 'broll_video'
      sourceFilePath: string
    }) => ipcRenderer.invoke(IPC.aiStudio.importManualSceneAsset, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    surgicalEditSceneFrame: (input: {
      runId: string
      sceneNumber: number
      instruction: string
      referenceIds?: string[]
      sourceAssetId?: string
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.surgicalEditSceneFrame, input) as Promise<{
        snapshot: AiStudioIpcWorkspaceSnapshot
        message: string
        assetVersion: number | null
        qcDecision: string | null
      }>,
    reviewSceneAsset: (input: {
      runId: string
      assetId: string
      decision: 'approved' | 'rejected' | 'pending'
      lockedByHuman?: boolean
    }) => ipcRenderer.invoke(IPC.aiStudio.reviewSceneAsset, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    enqueueGeneration: (input: {
      runId: string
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
      priority?: 'manual' | 'batch' | 'background'
      requestNewVersion?: boolean
      editExistingVersion?: boolean
      revisionReason?: string
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.enqueueGeneration, input) as Promise<{
        queuedTaskId: string
        requestId: string
        queue: 'flow_image' | 'flow_video' | 'comfy_lipsync'
        attachedToExisting?: boolean
        status?: 'queued' | 'already_in_progress' | 'scheduled_new_version'
        priority?: 'manual' | 'batch' | 'background'
        coexistingWithBatch?: boolean
        message?: string
      }>,
    enqueueLipsyncBatch: (input: {
      runId: string
      authorizationId?: string
      sceneNumbers: number[]
      allowTemporaryPodCreation?: boolean
      temporaryPodGpuAllowlist?: string[]
      terminateTemporaryPodOnFinish?: boolean
      useNetworkVolume?: boolean
      networkVolumeId?: string
      dataCenterIds?: string[]
      workflowPreset?: 'ltx-2.3-hq-a' | 'ltx-2.3-hq-b' | 'ltx-2.3-hq-c' | 'ltx-2.3'
      priority?: number
      confirmPaidGpuCost?: boolean
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.enqueueLipsyncBatch, input) as Promise<{
        queuedTaskId: string
        batchRequestId: string
        sceneCount: number
        queue: 'flow_image' | 'flow_video' | 'comfy_lipsync'
        workflowPreset?: 'ltx-2.3-hq-a' | 'ltx-2.3-hq-b' | 'ltx-2.3-hq-c' | 'ltx-2.3'
        maxConcurrency?: number
      }>,
    getFactoryStatus: () => ipcRenderer.invoke(IPC.aiStudio.getFactoryStatus),
    getStorageOverview: () => ipcRenderer.invoke(IPC.aiStudio.getStorageOverview),
    getOperationalDiagnostics: (filter?: { runId?: string; sceneId?: string; jobId?: string; limit?: number }) =>
      ipcRenderer.invoke(IPC.aiStudio.getOperationalDiagnostics, filter ?? {}),
    getProductionFinalReport: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.getProductionFinalReport, { runId }),
    listSceneAssetVersions: (input: {
      runId: string
      sceneNumber: number
      assetRole: 'frame_image' | 'lipsync_video' | 'broll_video'
    }) => ipcRenderer.invoke(IPC.aiStudio.listSceneAssetVersions, input),
    selectSceneAssetVersion: (input: { runId: string; assetId: string; syncTimeline?: boolean }) =>
      ipcRenderer.invoke(IPC.aiStudio.selectSceneAssetVersion, input),
    previewLocalizedInvalidation: (input: Record<string, unknown>) =>
      ipcRenderer.invoke(IPC.aiStudio.previewLocalizedInvalidation, input),
    setComfyQueuePriority: (input: { itemId: string; priority: number }) =>
      ipcRenderer.invoke(IPC.aiStudio.setComfyQueuePriority, input),
    cancelComfyQueueItem: (input: { itemId: string }) =>
      ipcRenderer.invoke(IPC.aiStudio.cancelComfyQueueItem, input) as Promise<{ cancelled: boolean }>,
    preparePerformanceBatch: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.preparePerformanceBatch, { runId }) as Promise<AiStudioPerformanceBatchPlan>,
    enqueueAllPerformances: (input: {
      runId: string
      confirmPaidGpuCost?: boolean
      useNetworkVolume?: boolean
      networkVolumeId?: string
      dataCenterIds?: string[]
      sceneNumbers?: number[]
      allowBeforeImageBarrier?: boolean
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.enqueueAllPerformances, input) as Promise<{
        plan: AiStudioPerformanceBatchPlan
        queued: { queuedTaskId: string; batchRequestId: string; sceneCount: number; queue: string; maxConcurrency?: number }
      }>,
    ensurePersistentLtx25Volume: (input: {
      runId: string
      name?: string
      sizeGb?: number
      maxMonthlyUsd?: number
      dataCenter?: string
      userAuthorizedExplicitly: true
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.ensurePersistentLtx25Volume, input) as Promise<{
        created: boolean
        volume: { id: string; name: string; sizeGb: number; dataCenter: string }
        estimatedMonthlyUsd: number
        selectionReason: string
      }>,
    pauseRun: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.pauseRun, runId) as Promise<AiStudioIpcWorkspaceSnapshot>,
    resumeRun: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.resumeRun, runId) as Promise<AiStudioIpcWorkspaceSnapshot>,
    finalizeRun: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.finalizeRun, runId) as Promise<AiStudioIpcWorkspaceSnapshot>,
    reopenRun: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.reopenRun, runId) as Promise<AiStudioIpcWorkspaceSnapshot>,
    cancelPendingJobs: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.cancelPendingJobs, runId) as Promise<{
        cancelledCount: number
        snapshot: AiStudioIpcWorkspaceSnapshot
      }>,
    deleteRun: (input: { runId: string; deleteDiskFolder?: boolean; deleteLinkedProject?: boolean }) =>
      ipcRenderer.invoke(IPC.aiStudio.deleteRun, input) as Promise<{
        deleted: boolean
        runId: string
        projectId: string
        projectName: string
        deletedLinkedProject: boolean
        trashedDiskFolder: boolean
        preservedArtistIdentity: true
      }>,
    reconcileExternalJob: (input: {
      runId: string
      targetRequestId: string
      providerOutcome: 'completed_and_billed' | 'never_received_by_provider'
      actualCredits?: number
      actualUsd?: number
      providerJobId?: string
      reconciliationNote?: string
    }) => ipcRenderer.invoke(IPC.aiStudio.reconcileExternalJob, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    assembleNativeTimeline: (input: {
      runId: string
      isolatedRevision?: boolean
      revisionName?: string
      windowStartSec?: number
      windowEndSec?: number
      allowOverwriteManualEdits?: boolean
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.assembleNativeTimeline, input) as Promise<{
        editorProjectId: string
        timelineVersion: number
        windowStartSec: number
        windowEndSec: number
        realClipsCount: number
        placeholderClipsCount: number
        manifestRelativePath: string
        preservedManualEdits?: boolean
        snapshot: AiStudioIpcWorkspaceSnapshot
      }>,
    restoreAiOriginalTimeline: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.restoreAiOriginalTimeline, { runId }) as Promise<{
        restored: boolean
        editorProjectId: string
        snapshot: AiStudioIpcWorkspaceSnapshot
      }>,
    exportLocalPreview: (input: {
      runId: string
      exportKind: 'preview_experimental' | 'final_approved'
      windowStartSec?: number
      windowEndSec?: number
      outputFileName?: string
      width?: number
      height?: number
      useEditorTimeline?: boolean
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.exportLocalPreview, input) as Promise<{
        exportKind: 'preview_experimental' | 'final_approved'
        outputPath: string
        relativePath: string
        sha256: string
        fileSize: number
        metaRelativePath: string
        usedEditorTimeline?: boolean
      }>,
    getProductionCostEstimate: (runId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.getProductionCostEstimate, { runId }) as Promise<
        import('../shared/aiStudio/ipcTypes').AiStudioProductionCostEstimate
      >,
    authorizeProductionBudget: (input: {
      runId: string
      approvedMaxRunpodUsd?: number | null
      approvedMaxFlowCredits?: number | null
      note?: string
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.authorizeProductionBudget, input) as Promise<{
        authorization: import('../shared/aiStudio/types').AiStudioPaidBudgetAuthorization
        snapshot: AiStudioIpcWorkspaceSnapshot
      }>,
    checkProvidersHealth: () =>
      ipcRenderer.invoke(IPC.aiStudio.checkProvidersHealth) as Promise<AiStudioIpcProvidersHealth>,
    listFlowImageModels: (input?: { forceRefresh?: boolean; selectedModelId?: string | null }) =>
      ipcRenderer.invoke(IPC.aiStudio.listFlowImageModels, input) as Promise<
        import('../shared/aiStudio/ipcTypes').AiStudioIpcFlowImageModelsResponse
      >,
    getFlowAccountCapabilities: (
      input?: import('../shared/aiStudio/ipcTypes').FlowAccountCapabilitiesRequestOptions,
    ) =>
      ipcRenderer.invoke(IPC.aiStudio.getFlowAccountCapabilities, input) as Promise<
        import('../shared/aiStudio/ipcTypes').FlowAccountCapabilitiesSnapshot
      >,
    updateRunSettings: (input: {
      runId: string
      requestedFormat?: import('../shared/aiStudio/types').AiStudioProductionFormat
      lipsyncWorkflowPreset?: string | null
      lipsyncCutDuration?:
        | import('../shared/aiStudio/productionDirectorConfig').AiStudioLipsyncCutDurationConfig
        | null
      brollResolutionStrategy?: import('../shared/aiStudio/productionDirectorConfig').AiStudioBrollResolutionStrategy
      primaryAiDirector?:
        | import('../shared/aiStudio/productionDirectorConfig').AiStudioPrimaryDirectorConfig
        | null
      imageModel?: string | null
      referenceImageModel?: string | null
      sceneImageModel?: string | null
      brollModel?: string | null
      flowModality?: 'auto' | 'free_only' | 'allow_paid'
      flowDownloadQuality?: 'original' | '1080p' | '4k'
      flowImageResolution?: string | null
      flowVideoResolution?: string | null
      autonomyLevel?: 'step_by_step' | 'concept_and_refs' | 'autonomous_bounded'
      finalizationMode?: 'auto_export' | 'review_before_export'
      editingDirectorProvider?: import('../shared/agents/claude').EditingDirectorProvider
      editingDirectorAutonomyMode?:
        | 'manual'
        | 'assisted'
        | 'autonomous_direction'
        | 'full_creative_director'
      creativeFreedom?:
        | import('../shared/creativeEngine/sessionContracts').ProductionCreativeFreedomPermissions
        | null
      sceneGenerationMode?: 'automatic' | 'manual_flow'
      referenceGenerationMode?: 'automatic' | 'manual_flow'
      userCreativeNotes?: string
    }) => ipcRenderer.invoke(IPC.aiStudio.updateRunSettings, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    reviewMemory: (input: {
      runId: string
      memoryId: string
      decision: 'confirmed' | 'dismissed' | 'deleted'
    }) => ipcRenderer.invoke(IPC.aiStudio.reviewMemory, input) as Promise<AiStudioIpcWorkspaceSnapshot>,
    listArtistIdentities: () =>
      ipcRenderer.invoke(IPC.aiStudio.listArtistIdentities) as Promise<
        import('../shared/aiStudio/ipcTypes').ArtistIdentitySummaryCard[]
      >,
    getArtistIdentity: (channelId: string) =>
      ipcRenderer.invoke(IPC.aiStudio.getArtistIdentity, channelId) as Promise<
        import('../shared/aiStudio/ipcTypes').ArtistIdentityWorkspaceSnapshot
      >,
    saveArtistIdentity: (input: import('../shared/aiStudio/ipcTypes').SaveArtistIdentityInput) =>
      ipcRenderer.invoke(IPC.aiStudio.saveArtistIdentity, input) as Promise<
        import('../shared/aiStudio/ipcTypes').ArtistIdentityWorkspaceSnapshot
      >,
    uploadArtistIdentityImage: (
      input: import('../shared/aiStudio/ipcTypes').UploadArtistIdentityImageInput,
    ) =>
      ipcRenderer.invoke(IPC.aiStudio.uploadArtistIdentityImage, input) as Promise<
        import('../shared/aiStudio/ipcTypes').ArtistIdentityWorkspaceSnapshot
      >,
    interpretArtistSheet: (
      input: import('../shared/aiStudio/ipcTypes').InterpretArtistSheetInput,
    ) =>
      ipcRenderer.invoke(IPC.aiStudio.interpretArtistSheet, input) as Promise<
        import('../shared/aiStudio/ipcTypes').ArtistIdentityWorkspaceSnapshot
      >,
    saveManualSheetCrop: (
      input: import('../shared/aiStudio/ipcTypes').SaveManualSheetCropInput,
    ) =>
      ipcRenderer.invoke(IPC.aiStudio.saveManualSheetCrop, input) as Promise<
        import('../shared/aiStudio/ipcTypes').ArtistIdentityWorkspaceSnapshot
      >,
    removeExtractedSheetCrop: (
      input: import('../shared/aiStudio/ipcTypes').RemoveExtractedSheetCropInput,
    ) =>
      ipcRenderer.invoke(IPC.aiStudio.removeExtractedSheetCrop, input) as Promise<
        import('../shared/aiStudio/ipcTypes').ArtistIdentityWorkspaceSnapshot
      >,
    removeArtistReferenceImage: (input: {
      channelId: string
      role: import('../shared/aiStudio/types').ArtistReferenceRole
      localPath: string
      memberId?: string | null
      equipmentId?: string | null
      explicitUserCharacterSheetReplace?: boolean
      explicitUserBandSheetReplace?: boolean
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.removeArtistReferenceImage, input) as Promise<
        import('../shared/aiStudio/ipcTypes').ArtistIdentityWorkspaceSnapshot
      >,
    reviewArtistMemory: (input: {
      channelId: string
      memoryId: string
      decision: 'confirmed' | 'dismissed' | 'deleted'
    }) =>
      ipcRenderer.invoke(IPC.aiStudio.reviewArtistMemory, input) as Promise<
        import('../shared/aiStudio/ipcTypes').ArtistIdentityWorkspaceSnapshot
      >,
    onRunUpdated: (callback: (event: AiStudioIpcRunUpdatedEvent) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: AiStudioIpcRunUpdatedEvent) => callback(data)
      ipcRenderer.on(IPC.aiStudio.runUpdated, listener)
      return () => {
        ipcRenderer.removeListener(IPC.aiStudio.runUpdated, listener)
      }
    },
    onAsyncJobUpdated: (callback: (event: AiStudioIpcAsyncJobUpdatedEvent) => void) => {
      const listener = (_: Electron.IpcRendererEvent, data: AiStudioIpcAsyncJobUpdatedEvent) =>
        callback(data)
      ipcRenderer.on(IPC.aiStudio.asyncJobUpdated, listener)
      return () => {
        ipcRenderer.removeListener(IPC.aiStudio.asyncJobUpdated, listener)
      }
    },
    onFlowAccountCapabilitiesUpdated: (
      callback: (snapshot: import('../shared/aiStudio/ipcTypes').FlowAccountCapabilitiesSnapshot) => void,
    ) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        data: import('../shared/aiStudio/ipcTypes').FlowAccountCapabilitiesSnapshot,
      ) => callback(data)
      ipcRenderer.on(IPC.aiStudio.flowAccountCapabilitiesUpdated, listener)
      return () => {
        ipcRenderer.removeListener(IPC.aiStudio.flowAccountCapabilitiesUpdated, listener)
      }
    },
    onProductionNotification: (
      callback: (event: import('../shared/aiStudio/ipcTypes').AiStudioProductionNotificationEvent) => void,
    ) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        data: import('../shared/aiStudio/ipcTypes').AiStudioProductionNotificationEvent,
      ) => callback(data)
      ipcRenderer.on(IPC.aiStudio.productionNotification, listener)
      return () => {
        ipcRenderer.removeListener(IPC.aiStudio.productionNotification, listener)
      }
    },
  },
  creativeRuntime: {
    getSnapshot: (opts?: { forceRefresh?: boolean }) =>
      ipcRenderer.invoke(IPC.creativeRuntime.getSnapshot, opts) as Promise<
        import('../shared/creativeRuntime/types').CreativeRuntimeSnapshot
      >,
    prepareDependency: (input: { dependencyId: string; projectId?: string; runId?: string }) =>
      ipcRenderer.invoke(IPC.creativeRuntime.prepareDependency, input) as Promise<
        import('../shared/creativeRuntime/sandboxAndDeps').PrepareDependencyResult
      >,
    listJobs: (opts?: { projectId?: string; runId?: string }) =>
      ipcRenderer.invoke(IPC.creativeRuntime.listJobs, opts) as Promise<{
        jobs: import('../shared/creativeRuntime/sandboxAndDeps').CreativeJobRecord[]
        budget: {
          cpuCores: number
          ramFreeGb: number
          maxConcurrentHeavyCpu: number
          maxConcurrentLightIo: number
          maxConcurrentProductions: 'unlimited'
          activeHeavyCount: number
          activeLightCount: number
          queuedCount: number
        }
      }>,
    cancelJob: (jobId: string) =>
      ipcRenderer.invoke(IPC.creativeRuntime.cancelJob, jobId) as Promise<boolean>,
    getMcpStatus: () =>
      ipcRenderer.invoke(IPC.creativeRuntime.getMcpStatus) as Promise<{
        servers: unknown[]
        ecosystemAudit: unknown[]
      }>,
    listReusableRecipes: () =>
      ipcRenderer.invoke(IPC.creativeRuntime.listReusableRecipes) as Promise<unknown[]>,
    listRemotionCompositions: (input: { editorProjectId: string; runId?: string }) =>
      ipcRenderer.invoke(IPC.creativeRuntime.listRemotionCompositions, input) as Promise<
        import('../shared/creativeRuntime/remotion').RemotionCompositionSummary[]
      >,
    getRemotionComposition: (input: {
      editorProjectId: string
      compositionId: string
      version?: number
      runId?: string
    }) =>
      ipcRenderer.invoke(IPC.creativeRuntime.getRemotionComposition, input) as Promise<
        import('../shared/creativeRuntime/remotion').RemotionCompositionDetail | null
      >,
    renderRemotionComposition: (
      input: import('../shared/creativeRuntime/remotion').RemotionRenderRequest,
    ) =>
      ipcRenderer.invoke(IPC.creativeRuntime.renderRemotionComposition, input) as Promise<
        import('../shared/creativeRuntime/remotion').RemotionRenderResult
      >,
    deleteRemotionComposition: (input: {
      editorProjectId: string
      compositionId: string
      version?: number
      runId?: string
    }) =>
      ipcRenderer.invoke(IPC.creativeRuntime.deleteRemotionComposition, input) as Promise<{
        deleted: number
      }>,
  },
  aiModels: {
    getSnapshot: () =>
      ipcRenderer.invoke(IPC.aiModels.getSnapshot) as Promise<import('../shared/aiModels/contracts').AiModelsSnapshot>,
    setEnabled: (enabled: boolean) =>
      ipcRenderer.invoke(IPC.aiModels.setEnabled, enabled) as Promise<import('../shared/aiModels/contracts').AiModelsSnapshot>,
    setAutoRotate: (autoRotate: boolean) =>
      ipcRenderer.invoke(IPC.aiModels.setAutoRotate, autoRotate) as Promise<import('../shared/aiModels/contracts').AiModelsSnapshot>,
    saveKey: (input: import('../shared/aiModels/contracts').SaveKeyInput) =>
      ipcRenderer.invoke(IPC.aiModels.saveKey, input) as Promise<import('../shared/aiModels/contracts').AiModelsSnapshot>,
    clearKey: (provider: import('../shared/aiModels/contracts').AiProviderId) =>
      ipcRenderer.invoke(IPC.aiModels.clearKey, provider) as Promise<import('../shared/aiModels/contracts').AiModelsSnapshot>,
    testProvider: (provider: import('../shared/aiModels/contracts').AiProviderId) =>
      ipcRenderer.invoke(IPC.aiModels.testProvider, provider) as Promise<import('../shared/aiModels/contracts').AiTestResult>,
    listUsage: () =>
      ipcRenderer.invoke(IPC.aiModels.listUsage) as Promise<import('../shared/aiModels/contracts').AiUsageEntry[]>,
    syncCatalog: () =>
      ipcRenderer.invoke(IPC.aiModels.syncCatalog) as Promise<import('../shared/aiModels/contracts').AiModelsSnapshot>,
  },
  stockMedia: {
    getSnapshot: () =>
      ipcRenderer.invoke(IPC.stockMedia.getSnapshot) as Promise<
        import('../shared/creativeEngine/stockMediaConfig').StockMediaSettingsSnapshot
      >,
    saveApiKey: (input: {
      provider: import('../shared/creativeEngine/stockMediaConfig').StockApiProviderId
      apiKey: string
    }) =>
      ipcRenderer.invoke(IPC.stockMedia.saveApiKey, input) as Promise<{
        summary: import('../shared/creativeEngine/stockMediaConfig').StockProviderPublicSummary
        snapshot: import('../shared/creativeEngine/stockMediaConfig').StockMediaSettingsSnapshot
      }>,
    clearApiKey: (
      provider: import('../shared/creativeEngine/stockMediaConfig').StockApiProviderId,
    ) =>
      ipcRenderer.invoke(IPC.stockMedia.clearApiKey, provider) as Promise<{
        summary: import('../shared/creativeEngine/stockMediaConfig').StockProviderPublicSummary
        snapshot: import('../shared/creativeEngine/stockMediaConfig').StockMediaSettingsSnapshot
      }>,
    testConnection: (input: {
      source: import('../shared/creativeEngine/stockAndResearch').StockSourceId
      sampleQuery?: string
    }) =>
      ipcRenderer.invoke(IPC.stockMedia.testConnection, input) as Promise<{
        result: import('../shared/creativeEngine/stockMediaConfig').StockConnectionTestResult
        snapshot: import('../shared/creativeEngine/stockMediaConfig').StockMediaSettingsSnapshot
      }>,
    setWikimediaEnabled: (enabled: boolean) =>
      ipcRenderer.invoke(IPC.stockMedia.setWikimediaEnabled, enabled) as Promise<
        import('../shared/creativeEngine/stockMediaConfig').StockMediaSettingsSnapshot
      >,
    addPersonalLibrary: (input: {
      name?: string
      rootDir: string
      defaultAuthor?: string
      defaultLicense?: string
    }) =>
      ipcRenderer.invoke(IPC.stockMedia.addPersonalLibrary, input) as Promise<
        import('../shared/creativeEngine/stockMediaConfig').StockMediaSettingsSnapshot
      >,
    removePersonalLibrary: (id: string) =>
      ipcRenderer.invoke(IPC.stockMedia.removePersonalLibrary, id) as Promise<
        import('../shared/creativeEngine/stockMediaConfig').StockMediaSettingsSnapshot
      >,
    search: (input: {
      query: string
      mediaKind: 'video' | 'image'
      sources?: Array<import('../shared/creativeEngine/stockAndResearch').StockSourceId>
      preferredAspect?: '16:9' | '9:16' | '1:1'
      minDurationSec?: number
      limitPerSource?: number
    }) => ipcRenderer.invoke(IPC.stockMedia.search, input) as Promise<unknown>,
  },
  localEnv: {
    getStatus: (opts?: { forceRefresh?: boolean }) =>
      ipcRenderer.invoke(IPC.localEnv.getStatus, opts) as Promise<
        import('../shared/localEnvironment').LocalEnvironmentStatus
      >,
    installAudio: (options?: import('../shared/localEnvironment').LocalEnvironmentInstallOptions) =>
      ipcRenderer.invoke(IPC.localEnv.installAudio, options) as Promise<
        import('../shared/localEnvironment').LocalEnvironmentStatus
      >,
    cancelInstall: () =>
      ipcRenderer.invoke(IPC.localEnv.cancelInstall) as Promise<boolean>,
    onProgress: (
      callback: (progress: import('../shared/localEnvironment').LocalEnvironmentInstallProgress) => void,
    ) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        data: import('../shared/localEnvironment').LocalEnvironmentInstallProgress,
      ) => callback(data)
      ipcRenderer.on(IPC.localEnv.progress, listener)
      return () => {
        ipcRenderer.removeListener(IPC.localEnv.progress, listener)
      }
    },
  },
  voice: {
    status: () =>
      ipcRenderer.invoke(IPC.voice.status) as Promise<
        import('../shared/voice/voiceInput').VoiceInputStatus
      >,
    transcribe: (request: import('../shared/voice/voiceInput').VoiceTranscribeRequest) =>
      ipcRenderer.invoke(IPC.voice.transcribe, request) as Promise<
        import('../shared/voice/voiceInput').VoiceTranscribeResult
      >,
    deleteClip: (filePath: string) =>
      ipcRenderer.invoke(IPC.voice.deleteClip, filePath) as Promise<boolean>,
    speak: (request: import('../shared/voice/voiceSpeech').VoiceSpeakRequest) =>
      ipcRenderer.invoke(IPC.voice.speak, request) as Promise<Uint8Array>,
  },
  compilations: {
    getWorkspace: (channelId?: string | null) =>
      ipcRenderer.invoke(IPC.compilations.getWorkspace, channelId) as Promise<
        import('../shared/compilations').CompilationWorkspace
      >,
    previewSelection: (input: {
      channelId?: string | null
      count?: number
      maxOverlapWithPrevious?: number
      pinnedTrackIds?: string[]
      excludedTrackIds?: string[]
      trackGapSec?: number
      seed?: number
      excludeCompilationId?: string | null
    }) =>
      ipcRenderer.invoke(IPC.compilations.previewSelection, input) as Promise<
        import('../shared/compilations').CompilationSelectionPlan
      >,
    create: (input: {
      channelId?: string | null
      name?: string
      count?: number
      maxOverlapWithPrevious?: number
      visualMode?: import('../shared/compilations').CompilationVisualMode
      visualPreset?: import('../shared/compilations').CompilationVisualPresetId
      showTrackTitles?: boolean
      trackGapSec?: number
      fadeSec?: number
      tracks?: Array<{
        trackId: string
        projectId?: string | null
        title?: string
        audioPath?: string
        durationSec?: number
        imagePath?: string | null
      }>
      scheduledDate?: string | null
      singleImagePath?: string | null
      notes?: string
    }) =>
      ipcRenderer.invoke(IPC.compilations.create, input) as Promise<
        import('../shared/compilations').CompilationRecord
      >,
    update: (
      id: string,
      patch: Partial<{
        name: string
        status: import('../shared/compilations').CompilationStatus
        visualMode: import('../shared/compilations').CompilationVisualMode
        visualPreset: import('../shared/compilations').CompilationVisualPresetId
        showTrackTitles: boolean
        trackGapSec: number
        fadeSec: number
        tracks: Array<{
          trackId: string
          projectId?: string | null
          title?: string
          audioPath?: string
          durationSec?: number
          imagePath?: string | null
        }>
        selectedTitle: string
        description: string
        hashtags: string
        tags: string
        scheduledDate: string | null
        notes: string
        singleImagePath: string | null
        selectedThumbPath: string | null
        rebuildDescriptionChapters: boolean
      }>,
    ) =>
      ipcRenderer.invoke(IPC.compilations.update, { id, patch }) as Promise<
        import('../shared/compilations').CompilationRecord
      >,
    remove: (id: string) =>
      ipcRenderer.invoke(IPC.compilations.remove, id) as Promise<boolean>,
    generateTexts: (input: string | { id: string; provider?: import('../shared/ai/providers').AtlasAiProviderId | null }) =>
      ipcRenderer.invoke(IPC.compilations.generateTexts, input) as Promise<
        import('../shared/compilations').CompilationRecord
      >,
    generateThumbs: (input: {
      id: string
      retryArtId?: string
      provider?: import('../shared/ai/providers').AtlasAiProviderId | null
      confirmedPaidRun: boolean
      uploadConsent: boolean
    }) =>
      ipcRenderer.invoke(IPC.compilations.generateThumbs, input) as Promise<
        import('../shared/compilations').CompilationRecord
      >,
    applyThumb: (input: { id: string; artId: string; alsoUseAsSingleImage?: boolean }) =>
      ipcRenderer.invoke(IPC.compilations.applyThumb, input) as Promise<
        import('../shared/compilations').CompilationRecord
      >,
    pickImage: (input: {
      id: string
      target: 'thumb' | 'single_image' | 'track_image'
      trackId?: string
    }) =>
      ipcRenderer.invoke(IPC.compilations.pickImage, input) as Promise<
        import('../shared/compilations').CompilationRecord | null
      >,
    buildEditorProject: (input: { id: string; recreate?: boolean }) =>
      ipcRenderer.invoke(IPC.compilations.buildEditorProject, input) as Promise<{
        compilation: import('../shared/compilations').CompilationRecord
        editorProjectId: string
      }>,
    scheduleInCalendar: (input: {
      id: string
      scheduledDate: string
      status?: import('../shared/types').ChannelVideoStatus
    }) =>
      ipcRenderer.invoke(IPC.compilations.scheduleInCalendar, input) as Promise<
        import('../shared/compilations').CompilationRecord
      >,
  },
}

contextBridge.exposeInMainWorld('atlas', api)

export type AtlasApi = typeof api
