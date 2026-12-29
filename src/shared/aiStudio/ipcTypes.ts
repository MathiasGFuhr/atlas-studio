import type { AtlasAiProviderId } from '../ai/providers'
import type {
  AiStudioApproval,
  AiStudioApprovalStatus,
  AiStudioAutonomyLevel,
  AiStudioGenerationMode,
  AiStudioCostLedgerEntry,
  AiStudioFinalizationMode,
  AiStudioGenerationReferenceAuditRecord,
  AiStudioMemoryItem,
  AiStudioPaidBudgetAuthorization,
  AiStudioProductionConfig,
  AiStudioProductionFormat,
  AiStudioProductionState,
  AiStudioRun,
  AiStudioSceneAssetRecord,
  ArtistBandMember,
  ArtistEquipmentReference,
  ArtistFormationType,
  ArtistIdentityProfile,
  ArtistMusicalIdentity,
  ArtistProductionEvaluation,
  ArtistReferenceRole,
  ArtistTattooSpec,
  ArtistWardrobePreferences,
  CharacterSheetSemanticCategory,
  CreativeConceptProposal,
  NormalizedSheetCropBox,
  ResearchReferenceRecord,
  VisualBibleDocument,
} from './types'
import type { VisualDependencyGraphState } from './visualDependencyEngine'
import type { ArtistIdentityReadinessReport } from './artistIdentityContinuity'
import type { LtxVersionCatalogEntry } from './ltxVersionCatalog'
import type { LtxPresetRuntimeId } from './ltx23Provisioning'
import type { OperationalDiagnosticRecord } from './operationalDiagnostics'
export type {
  AiStudioBrollResolutionStrategy,
  AiStudioDirectorProvider,
  AiStudioDirectorStageId,
  AiStudioLipsyncCutDurationConfig,
  AiStudioLipsyncCutDurationMode,
  AiStudioPrimaryDirectorConfig,
  AiStudioProviderLiveSummary,
  AiStudioStageDirectorOverride,
} from './productionDirectorConfig'
export type {
  OperationalDiagnosticRecord,
  OperationalOccurrenceStatus,
} from './operationalDiagnostics'
export type { LtxVersionCatalogEntry } from './ltxVersionCatalog'
export type {
  AiStudioFlowImageModelOption,
  AiStudioIpcFlowImageModelsResponse,
} from './flowImageModels'
export type {
  FlowAccountCapabilitiesRequestOptions,
  FlowAccountCapabilitiesSnapshot,
  FlowAccountCapabilitiesSourceStatus,
  FlowAccountDiscoveryTrigger,
  FlowAccountUpscaleOption,
  FlowDiscoveredModalityOption,
  FlowModelPricingStatus,
} from './flowAccountCapabilities'
export type {
  StoryboardEmotionalIntensity,
  StoryboardPlanningProgress,
  StoryboardPlanningStage,
  StoryboardProductionEstimates,
  StoryboardSceneCategory,
  StoryboardSceneSpec,
  StoryboardValidationIssue,
  StoryboardValidationReport,
  StoryboardVideoEngine,
} from './storyboardEngine'
export type { RunGenerationCountersReconciliation } from './generationCountersReconciliation'
import type {
  StoryboardPlanningProgress,
  StoryboardProductionEstimates,
  StoryboardValidationReport,
} from './storyboardEngine'
export type {
  MusicQcIssue,
  MusicQcIssueCode,
  MusicQcRetryWindow,
  MusicQualityControlReport,
} from './musicQualityControl'
export type {
  AiStudioMusicalInterpretationProvenance,
  AiStudioMusicalInterpretationRecord,
  MusicalAiInterpretationOutput,
} from './musicInterpretation'
export type {
  AiStudioBpmAssessment,
  AiStudioBpmConfidence,
  AiStudioBpmStatus,
} from './bpmAssessment'
export type {
  CoverageCategory,
  CoverageEditorialMediaResolutionMode,
  CoverageEditorialVisualSubType,
  CoverageMapAuthorialProvenance,
  CoverageMapBaselineComparison,
  CoverageMapDownstreamContracts,
  CoverageMapEditPatch,
  CoverageMapEditorialReservation,
  CoverageMapPerformanceUnit,
  CoverageMapRecord,
  CoverageMapTimelineSlot,
  CoverageMapValidationIssue,
  CoverageMapValidationReport,
  CoveragePerformanceDeliveryMode,
  CoveragePerformanceWorkflowCheck,
  CoverageReusableSubSlice,
} from './coverageMap'
import type { MusicSegmentSubEvent, MusicSegmentTimingSpec, MusicStructureEdit } from '../musicAnalysis'
import type { RunGenerationCountersReconciliation } from './generationCountersReconciliation'
import type { MusicQualityControlReport } from './musicQualityControl'
import type { AiStudioMusicalInterpretationRecord } from './musicInterpretation'
import type { AiStudioBpmAssessment } from './bpmAssessment'
import type { CoverageMapRecord } from './coverageMap'

export type AiStudioMusicAnalysisStage =
  | 'analyzing_audio'
  | 'detecting_vocal_activity'
  | 'separating_vocals'
  | 'transcribing_music'
  | 'aligning_lyrics'
  | 'verifying_sync'
  | 'repairing_inconsistent_segments'
  | 'interpreting_with_ai'
  | 'planning_cuts'
  | 'persisting_results'
  | 'completed'
  | 'failed'

export interface AiStudioMusicAnalysisProgress {
  stage: AiStudioMusicAnalysisStage
  label: string
  detail: string
  stepIndex: number
  stepCount: number
  percent: number | null
  indeterminate?: boolean
  startedAt: string
  updatedAt: string
  completedStages: AiStudioMusicAnalysisStage[]
  usedVocalSeparation?: boolean
  usedRetryRepair?: boolean
}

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

export type ReferenceBatchApprovalMode = 'guided' | 'autonomous'

export type ReferenceBatchStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'waiting_human_approval'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'budget_exhausted'

export type FlowMediaPipelineStage =
  | 'waiting_dependencies'
  | 'queued'
  | 'creating_flow_project'
  | 'preparing_request'
  | 'submitting_to_flow'
  | 'accepted_by_flow'
  | 'generating_in_flow'
  | 'awaiting_result'
  | 'completed_in_flow'
  | 'downloading'
  | 'saved_in_atlas'
  | 'evaluating_quality'
  | 'recovering_connection'
  | 'approved'
  | 'rejected'
  | 'reconciling'
  | 'paused'
  | 'cancelled'
  | 'failed'
  | 'needs_intervention'

export interface FlowItemStageTimestamps {
  submittedAt?: string
  flowCompletedAt?: string
  detectedAt?: string
  downloadStartedAt?: string
  downloadFinishedAt?: string
  savedToAtlasAt?: string
  dbPersistedAt?: string
  uiNotifiedAt?: string
  qcStartedAt?: string
  qcFinishedAt?: string
}

export type ReferenceBatchItemStatus =
  | 'pending'
  | 'waiting_dependencies'
  | 'generating'
  | 'qc_reviewing'
  | 'waiting_human_approval'
  | 'approved'
  | 'rejected'
  | 'failed'
  | 'skipped_already_approved'
  | 'cancelled'

export type ReferenceBatchLivePhase =
  | 'idle'
  | 'generating'
  | 'downloading'
  | 'saved_in_atlas'
  | 'qc_reviewing'
  | 'auto_approved'
  | 'retrying_after_rejection'
  | 'waiting_human_approval'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'budget_exhausted'

export interface ReferenceBatchActivityEntry {
  atIso: string
  refId: string
  label: string
  phase: ReferenceBatchLivePhase
  message: string
}

export interface ReferenceBatchItemState {
  refId: string
  label: string
  topoIndex: number
  status: ReferenceBatchItemStatus
  attempts: number
  maxAttempts: number
  currentJobId: string | null
  providerJobId: string | null
  lastError: string | null
  lastQcScore: number | null
  lastQcSummary: string | null
  lastQcRejectionReasons: string[]
  promptRevisedCount: number
  /** Quando true, anexa reforço facial complementar na nova tentativa após reprovação facial. */
  useFaceReinforcementOnRetry?: boolean
  /** Esperas por indisponibilidade de infraestrutura (não consomem tentativas de geração). */
  infraRetries?: number
  /** Natureza da última falha: infraestrutura nunca é reprovação artística do QC. */
  failureKind?: 'infrastructure' | 'qc_rejection' | 'technical' | null
  /** Categoria da última falha (taxonomia única do Flow: session_busy, rate_limit, remote_result_uncertain…). */
  lastFailureCategory?: string | null
  /** Próxima tentativa automática (backoff adaptativo persistido; sobrevive a reinicializações). */
  nextAttemptAt?: string | null
  /** Retentativas técnicas (upload, erro temporário do provedor) — nunca consomem tentativas artísticas. */
  technicalRetries?: number
  /** requestId de um envio com resultado remoto incerto: reconciliar com ESTE id antes de qualquer reenvio. */
  pendingReconcileRequestId?: string | null
  /** Falhas do avaliador de QC (infraestrutura): reavaliar a MESMA imagem, sem regenerar. */
  qcEvaluatorFailures?: number
  /** Geração manual em andamento para este alvo (o lote não reenvia enquanto isso). */
  externallyClaimed?: boolean
  /** Estágio intermediário real na cadeia Flow → download → Atlas → QC. */
  pipelineStage?: FlowMediaPipelineStage
  /** Motivo rastreável da última decisão (ex.: reaproveitada, reconciliada, regenerada). */
  lastDecisionReason?: string | null
  /** Timestamps reais por etapa deste item para auditoria de latência. */
  stageTimestamps?: FlowItemStageTimestamps
  updatedAt: string
}

export interface ReferenceBatchRecord {
  batchId: string
  ownerUserId: string
  projectId: string
  runId: string
  authorizationId?: string | null
  approvalMode: ReferenceBatchApprovalMode
  status: ReferenceBatchStatus
  /** Fase detalhada em tempo real para feedback explícito no Modo Autônomo. */
  currentPhase?: ReferenceBatchLivePhase
  currentRefId: string | null
  /** Próxima referência elegível na fila topológica (exibida durante execução contínua). */
  nextRefId?: string | null
  nextRefLabel?: string | null
  currentStageLabel: string
  maxRetriesPerRef: number
  orderedRefIds: string[]
  items: Record<string, ReferenceBatchItemState>
  totalTargets: number
  completedCount: number
  approvedCount: number
  rejectedCount: number
  pendingCount: number
  creditsUsedInBatch: number
  imagesGeneratedInBatch: number
  /** `true` quando o lote iniciou com modalidade confirmada em 0 créditos (bloqueia cobrança surpresa no meio do lote). */
  startedWithFreeModality?: boolean
  startedAt: string
  elapsedMs: number
  lastResumedAt: string | null
  pausedAt: string | null
  finishedAt: string | null
  errorMessage: string | null
  recentActivity?: ReferenceBatchActivityEntry[]
  /** Referências em processamento simultâneo (geração, fila do provedor ou QC) — pipeline paralela. */
  inFlightRefIds?: string[]
  /** Falhas transitórias recuperadas automaticamente neste lote (sem intervenção do usuário). */
  transientFailuresRecovered?: number
  /** Motivo da pausa: distingue pausa do usuário de interrupção por reinicialização (retomável sozinha). */
  pauseReason?: 'user' | 'restart_interrupted' | 'provider_unavailable' | 'needs_attention' | null
  /** Retomadas automáticas já tentadas para falhas transitórias (com teto seguro). */
  autoResumeAttempts?: number
  /** `true` quando o lote foi iniciado/conduzido pelo orquestrador autônomo (retomada contínua sem travar em espera humana). */
  autonomousAdvancerOwned?: boolean
  /** Quantidade de rodadas de retomada autônoma já executadas para este lote de referências. */
  autonomousResumeRounds?: number
  /** Horário previsto para próxima retomada automática quando em pausa transitória. */
  nextAutoResumeAt?: string | null
  /** Diagnóstico detalhado da última parada do lote. */
  lastStopReasonDetail?: string | null
  updatedAt: string
}

export type SceneFrameBatchScope = 'all_scenes' | 'broll_only'

export type BrollVideoBatchItemStatus =
  | 'not_applicable'
  | 'waiting_approved_frame'
  | 'ready_to_generate'
  | 'generating'
  | 'completed'
  | 'error'
  | 'paused_needs_intervention'
  | 'skipped_already_completed'
  | 'cancelled'

export type SceneFrameBatchStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'waiting_human_approval'
  | 'completed'
  | 'cancelled'
  | 'failed'

export type SceneFrameBatchItemStatus =
  | 'pending'
  | 'evaluating_existing'
  | 'generating'
  | 'qc_reviewing'
  | 'waiting_human_approval'
  | 'approved'
  | 'rejected'
  | 'failed'
  | 'skipped_already_approved'
  | 'cancelled'

export type SceneFrameBatchLivePhase =
  | 'idle'
  | 'evaluating_existing'
  | 'generating'
  | 'downloading_frame'
  | 'qc_reviewing'
  | 'auto_approved'
  | 'retrying_after_rejection'
  | 'ready_for_broll_video'
  | 'generating_broll_video'
  | 'downloading_broll_video'
  | 'broll_video_completed'
  | 'broll_video_paused'
  | 'watchdog_reconciling'
  | 'preparing_ltx'
  | 'waiting_human_approval'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed'

export type SceneFrameBatchQueueName =
  | 'images'
  | 'qc'
  | 'brollVideos'
  | 'downloads'
  | 'ltxPrep'

export type SceneFrameBatchQueueStatus =
  | 'idle'
  | 'active'
  | 'waiting_provider'
  | 'paused'
  | 'completed'
  | 'error'

export interface SceneFrameBatchQueueState {
  name: SceneFrameBatchQueueName
  label: string
  status: SceneFrameBatchQueueStatus
  activeCount: number
  queuedCount: number
  completedCount: number
  failedCount: number
  pausedCount: number
  totalCount: number
  currentSceneIds: string[]
  detailLabel: string
  updatedAt: string
}

export type RemoteFlowJobReconciliationState =
  | 'processing'
  | 'completed'
  | 'not_found'
  | 'definitively_failed'
  | 'indeterminate'

export interface RemoteJobReconciliationSnapshot {
  state: RemoteFlowJobReconciliationState
  kind: 'frame_image' | 'broll_video'
  sceneNumber: number
  sceneId: string
  providerJobId: string | null
  requestId: string
  flowProjectId: string | null
  flowProjectUrl: string | null
  remoteMediaId: string | null
  startFrameFileName?: string | null
  lastCheckedAt: string
  nextCheckAt: string | null
  attempts: number
  summary: string
  canSafelyResubmit: boolean
}

export interface SceneFrameBatchWatchdogJob {
  providerJobId: string
  requestId: string
  jobId: string | null
  kind: 'frame_image' | 'broll_video'
  sceneNumber: number
  sceneId: string
  model: string | null
  isLowerPriority: boolean
  status: 'queued' | 'running' | 'downloading' | 'recovering' | 'completed' | 'failed' | 'timed_out'
  submittedAt: string
  lastCheckedAt: string | null
  timeoutMs: number
  elapsedSec: number
  recoveredFromUncertain?: boolean
  stageLabel: string
}

export interface SceneFrameBatchActivityEntry {
  atIso: string
  sceneNumber: number | null
  sceneId: string
  phase: SceneFrameBatchLivePhase
  message: string
}

export interface SceneFrameBatchItemState {
  sceneNumber: number
  sceneId: string
  category: 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL'
  orderIndex: number
  status: SceneFrameBatchItemStatus
  attempts: number
  maxAttempts: number
  currentJobId: string | null
  providerJobId: string | null
  latestAssetId: string | null
  latestVersion: number
  lastError: string | null
  lastQcScore: number | null
  lastQcSummary: string | null
  lastQcRejectionReasons: string[]
  promptRevisedCount: number
  /** Estratégia identificável de correção inteligente aplicada na última regeneração (Seções 5 e 7). */
  lastCorrectionStrategyId?: string | null
  lastCorrectionStrategyLabel?: string | null
  triedCorrectionStrategyIds?: string[]
  /** Referências rebalanceadas pela estratégia de correção (ex.: removendo BandSheet conflitante). */
  adjustedPertinentRefIds?: string[] | null
  /** Retentativas de recuperação do avaliador de QC sem regenerar a imagem (Seção 4). */
  qcEvaluatorRetries?: number
  /** Estado do download/validação do frame inicial. */
  frameDownloadStatus?: 'idle' | 'downloading' | 'downloaded' | 'error'
  /** Identificadores remotos persistidos do frame para reconciliação após reinício. */
  frameFlowProjectId?: string | null
  frameRemoteMediaId?: string | null
  frameReconciliation?: RemoteJobReconciliationSnapshot | null
  /** Estado do vídeo B-roll encadeado automaticamente (Frame B-roll → QC → Vídeo B-roll). */
  videoStatus?: BrollVideoBatchItemStatus
  videoAttempts?: number
  maxVideoAttempts?: number
  /** Envios confirmados como nunca renderizados pelo Flow (timeout + ausência confirmada); não consomem tentativa, mas têm limite. */
  videoNotRenderedStrikes?: number
  currentVideoJobId?: string | null
  videoProviderJobId?: string | null
  /** Identificadores remotos persistidos do vídeo B-roll para reconciliação após reinício. */
  videoFlowProjectId?: string | null
  videoRemoteMediaId?: string | null
  videoReconciliation?: RemoteJobReconciliationSnapshot | null
  latestVideoAssetId?: string | null
  latestVideoVersion?: number
  lastVideoError?: string | null
  lastVideoErrorCode?: string | null
  /** Estado do download/validação técnica (ffprobe) do vídeo B-roll. */
  videoDownloadStatus?: 'idle' | 'downloading' | 'downloaded' | 'error'
  /** Preparação não-bloqueante para ComfyUI LTX-2.5 (cenas vocais/instrumentais). */
  ltxPrepStatus?: 'not_applicable' | 'waiting_frame' | 'ready' | 'blocked'
  ltxPrepNote?: string | null
  /** Estágio intermediário real do frame na cadeia Flow → download → Atlas → QC. */
  framePipelineStage?: FlowMediaPipelineStage
  /** Estágio intermediário real do vídeo B-roll na cadeia Flow → download → Atlas. */
  videoPipelineStage?: FlowMediaPipelineStage
  /** Motivo rastreável da última decisão (reuso, reconciliação, regeneração). */
  lastDecisionReason?: string | null
  /** Timestamps reais por etapa do frame/vídeo para auditoria de latência. */
  stageTimestamps?: FlowItemStageTimestamps
  updatedAt: string
}

export interface SceneFrameBatchRecord {
  batchId: string
  ownerUserId: string
  projectId: string
  runId: string
  authorizationId?: string | null
  approvalMode: ReferenceBatchApprovalMode
  /** Escopo do lote: todas as cenas do storyboard (com encadeamento B-roll) ou exclusivamente a cadeia B-roll. */
  scope?: SceneFrameBatchScope
  /** Quando true (padrão), cenas B-roll com frame aprovado disparam automaticamente o vídeo B-roll no Veo/Google Flow. */
  autoChainBrollVideos?: boolean
  /** Protocolo Piloto (Seção 14.3): quando true, para imediatamente ao cumprir a Barreira de Imagens sem liberar vídeos/GPU. */
  stopAtImageBarrier?: boolean
  /** Teto opcional de créditos por job de imagem repassado ao FlowPilot (0 = trava gratuita fail-closed). */
  maxCreditsPerJob?: number
  /** Qualidade de download Veo (padrão econômico: 'original' 720p sem upscale pago). */
  brollDownloadQuality?: 'original' | '1080p' | '4k'
  status: SceneFrameBatchStatus
  currentPhase?: SceneFrameBatchLivePhase
  currentSceneNumber: number | null
  currentSceneId: string | null
  nextSceneNumber?: number | null
  nextSceneId?: string | null
  currentStageLabel: string
  maxRetriesPerScene: number
  orderedSceneNumbers: number[]
  items: Record<string, SceneFrameBatchItemState>
  totalTargets: number
  completedCount: number
  generatedCount: number
  approvedCount: number
  rejectedCount: number
  pendingCount: number
  /** Contadores específicos da cadeia completa B-roll: Frame B-roll → QC → Vídeo B-roll. */
  brollTotalScenes?: number
  brollFramesPendingCount?: number
  brollFramesApprovedCount?: number
  brollVideosGeneratingCount?: number
  brollVideosCompletedCount?: number
  brollVideosErrorCount?: number
  brollVideosPausedCount?: number
  videosGeneratedInBatch?: number
  creditsUsedInBatch: number
  imagesGeneratedInBatch: number
  /** Telemetria independente por fila operacional (Imagens, QC, Vídeos Veo, Downloads, Preparo LTX-2.5). */
  queues?: Record<SceneFrameBatchQueueName, SceneFrameBatchQueueState>
  /** Jobs remotos atualmente monitorados pelo Watchdog no Google Flow / FlowPilot (sem duplicação). */
  remoteWatchdogJobs?: SceneFrameBatchWatchdogJob[]
  /** Jobs remotos em reconciliação automática periódica no Google Flow (sem travar as demais cenas). */
  remoteReconcilingJobs?: RemoteJobReconciliationSnapshot[]
  /** Capacidade real de concorrência detectada do provedor FlowPilot/Flow (ex.: 1 no FlowPilot local Chrome). */
  providerMaxConcurrency?: number
  /** Total de mídias (frames + vídeos) baixadas e validadas tecnicamente pela fila de downloads. */
  downloadedMediaCount?: number
  /** Total de jobs remotos reconciliados/recuperados automaticamente pelo Watchdog sem duplicação. */
  recoveredJobsCount?: number
  /** Cenas vocais/instrumentais com frame aprovado + recorte de áudio pronto para LTX-2.5. */
  ltxReadyScenesCount?: number
  /** Total de cenas de performance (vocal + instrumental) no lote. */
  ltxTotalPerformanceScenes?: number
  /** `true` quando o lote iniciou com modalidade de imagem confirmada em 0 créditos. */
  startedWithFreeModality?: boolean
  /** `true` quando o lote iniciou com modalidade de vídeo B-roll confirmada em 0 créditos (bloqueia cobrança surpresa no meio do lote). */
  startedWithFreeVideoModality?: boolean
  startedAt: string
  elapsedMs: number
  lastResumedAt: string | null
  pausedAt: string | null
  finishedAt: string | null
  errorMessage: string | null
  recentActivity?: SceneFrameBatchActivityEntry[]
  updatedAt: string
  /**
   * Lote conduzido pelo Modo Autônomo (iniciado pelo orquestrador ou retomado explicitamente pelo usuário):
   * só esses lotes são retomados sozinhos quando param aguardando atenção.
   */
  autonomousAdvancerOwned?: boolean
  /** Rodadas de retomada automática já feitas (limite fixo, sem laço infinito). */
  autonomousResumeRounds?: number
  /** Motivo da pausa: distingue pausa explícita do usuário de interrupção por reinício ou indisponibilidade. */
  pauseReason?: 'user' | 'restart_interrupted' | 'provider_unavailable' | 'needs_attention' | null
  /** Falhas transitórias recuperadas automaticamente neste lote sem intervenção humana. */
  transientFailuresRecovered?: number
  /** Retomadas automáticas já tentadas para pausas transitórias (com teto seguro). */
  autoResumeAttempts?: number
  /** Horário previsto para próxima retomada automática quando em pausa transitória. */
  nextAutoResumeAt?: string | null
  /** Diagnóstico detalhado da última parada do lote. */
  lastStopReasonDetail?: string | null
  /** Estado persistido da máquina de fases por produção e Barreira de Conclusão das Imagens. */
  storyboardPhaseState?: import('./storyboardPhaseMachine').ProductionStoryboardPhaseState | null
}

export interface AiStudioProductionConsumptionSummary {
  /** Saldo real atual do Google Flow (via FlowPilot / cache verificado — informativo, conta compartilhável). */
  flowBalanceCredits: number | null
  /** Créditos Google Flow efetivamente consumidos nesta produção (confirmados + estimados de operações do Atlas; nunca inclui terceiros). */
  flowCreditsConsumed: number
  /** Créditos Google Flow confirmados diretamente pelo provedor em operações do Atlas. */
  flowCreditsConfirmedAtlas?: number
  /** Créditos Google Flow estimados pelo catálogo quando o provedor não reportou por job. */
  flowCreditsEstimatedAtlas?: number
  /** Variação observada no saldo global compartilhado sem atribuição confirmada ao Atlas (ex.: uso por terceiros). */
  flowUnattributedBalanceDelta?: number
  /** Quantidade de operações Flow concluídas cujo custo unitário era desconhecido no provedor. */
  flowOperationsWithUnknownCost?: number
  /** Créditos Google Flow reservados em jobs ativos / aguardando reconciliação. */
  flowCreditsReserved: number
  /** Créditos de upscale (1080p/4K) consumidos ou reservados nesta produção. */
  flowUpscaleCredits: number
  /** Quantidade de imagens geradas (referências + frames iniciais, incluindo regenerações). */
  imagesGeneratedCount: number
  /** Quantidade de vídeos Google Flow (B-roll) gerados. */
  videosGeneratedCount: number
  /** Quantidade de jobs ComfyUI / Lipsync executados. */
  comfyJobsCount: number
  /** Quantidade de regenerações realizadas nesta produção. */
  regenerationsCount: number
  /** Tempo acumulado de GPU (em segundos) nos jobs ComfyUI / RunPod. */
  gpuSecondsTotal: number
  /** Custo real acumulado no RunPod (US$). */
  runpodUsdConsumed: number
  /** Custo reservado no RunPod em jobs em execução / incertos (US$). */
  runpodUsdReserved: number
  /** Jobs externos em estado incerto aguardando reconciliação operacional. */
  uncertainJobsCount: number
  /** Registros históricos de autorizações legadas preservados exclusivamente para auditoria. */
  legacyAuditApprovalsCount: number
}

export type AiStudioOperationKind =
  | 'music_analysis'
  | 'creative_concepts'
  | 'coverage_map'
  | 'art_direction'
  | 'references'
  | 'storyboard'
  | 'scene_frames'
  | 'broll_videos'
  | 'comfy_performances'
  | 'quality_control'
  | 'editing'
  | 'export'

export interface AiStudioActiveOperationRecord {
  operationId: string
  runId: string
  kind: AiStudioOperationKind
  status: 'running' | 'completed' | 'failed'
  stage: string
  stageLabel: string
  /** Porcentagem real (0–100) quando há progresso mensurável; null para barra indeterminada. */
  percent: number | null
  startedAt: string
  updatedAt: string
  completedAt: string | null
  errorMessage: string | null
}

export type ConceptLockMode =
  | 'unlocked'
  | 'locked_in_progress'
  | 'locked_with_dependents'

export interface AiStudioConceptLockState {
  mode: ConceptLockMode
  locked: boolean
  /** False quando há operação derivada em andamento (Bíblia Visual, referências, storyboard etc.): troca estritamente bloqueada. */
  canSwitchNow: boolean
  /** True quando há artefatos derivados já persistidos e a troca exige confirmação forte + invalidação em cascata. */
  requiresConfirmationToSwitch: boolean
  activeConceptId: string | null
  activeConceptTitle: string | null
  /** Etapa atual associada ao bloqueio. */
  lockingStage: string
  /** Rótulo curto para badge na tela da produção e na Central. */
  statusLabel: string
  /** Motivo claro exibido ao usuário (inclusive ao tentar trocar durante bloqueio). */
  reasonMessage: string
  dependents: {
    hasVisualBible: boolean
    visualBibleVersion: number | null
    referencesCount: number
    generatedReferencesCount: number
    scenesCount: number
    promptsCount: number
    sceneAssetsCount: number
    hasEditorProject: boolean
  }
}

export interface HubRunOccurrenceSummary {
  /** Total de ocorrências registradas no histórico desta produção (sem ocultar nenhuma). */
  totalCount: number
  /** Bloqueios reais ativos que exigem ação do usuário (inclui trava ativa de custo inesperado). */
  actionRequiredCount: number
  /** Falhas transitórias atualmente em recuperação automática. */
  autoRecoveringCount: number
  /** Ocorrências antigas já resolvidas e preservadas no histórico. */
  resolvedCount: number
  /** Indica se há alerta ativo de proteção contra custo inesperado bloqueando gastos não autorizados. */
  hasActiveCostGuard: boolean
  /** Resumo curto do bloqueio principal ativo (apenas quando actionRequiredCount > 0). */
  primaryBlockerSummary: string | null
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
  consumption?: {
    flowCreditsConsumed: number
    imagesGeneratedCount: number
    videosGeneratedCount: number
    comfyJobsCount: number
    runpodUsdConsumed: number
  }
  /** Preservado apenas para auditoria histórica legada; não impõe tetos operacionais. */
  activeApproval?: {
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
  /** Progresso REAL calculado exclusivamente de estados e mídias persistidos no banco (Seção 8). */
  progress?: {
    overallPercent: number
    stageSummary: string
    refsApproved: number
    refsTotal: number
    framesDone: number
    framesTotal: number
    brollDone: number
    brollTotal: number
    performancesDone: number
    performancesTotal: number
    qcApprovedCount: number
    qcRejectedCount: number
    qcPendingCount: number
    exportStatus: 'none' | 'preview_only' | 'final_ready'
    finalMp4Path: string | null
    /** Contagem real de tarefas concluídas na produção (derivada do estado persistido). */
    tasksCompletedCount?: number
    /** Contagem real de tarefas pendentes na produção (derivada do estado persistido). */
    tasksPendingCount?: number
    /** Contagem real de tarefas em andamento agora. */
    tasksInProgressCount?: number
    /** Próxima etapa real no fluxo desta produção. */
    nextStepLabel?: string
  }
  /** Preferência de finalização configurada para esta produção. */
  finalizationMode?: AiStudioFinalizationMode
  /** Orçamento pago autorizado continuamente para esta produção (se houver). */
  paidBudgetAuthorization?: AiStudioPaidBudgetAuthorization | null
  /** Tempo decorrido real desde o início da produção (segundos). */
  elapsedSec?: number
  /** Posição real nas filas globais persistentes (Flow / ComfyUI). */
  queuePosition?: {
    flowImageRank: number | null
    flowVideoRank: number | null
    comfyRank: number | null
    comfyItemId: string | null
    comfyPriority: number | null
  }
  /** Bloqueadores reais identificados no estado persistido. */
  blockers?: string[]
  /** Histórico estruturado de ocorrências desta produção (sem ocultar falhas nem remover logs). */
  diagnostics?: OperationalDiagnosticRecord[]
  /** Resumo classificado das ocorrências (bloqueios reais, recuperação automática e resolvidas). */
  occurrences?: HubRunOccurrenceSummary
  /** Operações atualmente em execução no backend persistente para esta produção (independente da tela aberta). */
  activeOperations?: AiStudioActiveOperationRecord[]
  /** Estado persistente de trava do conceito criativo ativo desta produção. */
  conceptLock?: AiStudioConceptLockState
}

export interface AiStudioIpcHubData {
  runs: AiStudioIpcRunSummary[]
  musicProjects: Array<{
    id: string
    name: string
    channelId: string | null
    channelName: string | null
    projectFolderPath?: string | null
  }>
  artists: Array<{ id: string; name: string; hasPermanentIdentity: boolean }>
  /** Modelo padrão de geração de imagens configurado nas Configurações do Atlas. */
  defaultImageModel?: string
  /** Versões LTX efetivamente operacionais para escolha individual por produção (LTX-2.3 / LTX-2.5). */
  ltxVersions?: LtxVersionCatalogEntry[]
  /** Saúde real do volume de armazenamento padrão (Seção 10). */
  storagePreflight?: {
    targetDir: string
    driveLetter: string | null
    freeGb: number | null
    totalGb: number | null
    status: 'healthy' | 'warning_low_space' | 'critical_insufficient'
    warningMessage: string | null
  }
  activeProfile?: {
    isIsolated: boolean
    databasePath: string
    ownerUserId: string
  }
}

export interface AiStudioDestinationFolderValidation {
  targetDir: string
  existsOnDisk: boolean
  probeDir: string
  writable: boolean
  hasSufficientSpace: boolean
  canProceed: boolean
  status: 'valid' | 'warning_low_space' | 'not_writable' | 'insufficient_space' | 'invalid_path'
  driveLetter: string | null
  freeBytes: number | null
  totalBytes: number | null
  freeGb: number | null
  totalGb: number | null
  minRequiredGb: number
  recommendedGb: number
  errorMessage: string | null
  warningMessage: string | null
  subfolders: string[]
  masterAudioInsideTarget: boolean
  masterAudioPreserved: true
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
  referenceImageModel?: string | null
  sceneImageModel?: string | null
  brollModel?: string
  projectFolderPath?: string | null
  /** True apenas quando o usuário escolheu manualmente outra pasta pelo botão "Personalizar pasta". */
  projectFolderCustomized?: boolean
  requestedComfyScenePercent?: number | null
  requestedBrollScenePercent?: number | null
  /** Quando false (padrão seguro), cria a produção em rascunho sem iniciar automaticamente a análise musical (P02). */
  startAnalysisOnCreate?: boolean
  productionConfig?: AiStudioProductionConfig | null
  /** `manual_flow`: o Atlas entrega o kit de prompts das cenas e o usuário gera no Flow à mão. */
  sceneGenerationMode?: AiStudioGenerationMode
  /** `manual_flow`: as referências visuais também são geradas à mão no Flow. */
  referenceGenerationMode?: AiStudioGenerationMode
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

/** Plano sem custo de "Gerar todas as performances" (LTX-2.3 HQ-A ou LTX-2.3 Original conforme a produção, sessão única de GPU). */
export interface AiStudioPerformanceBatchPlan {
  runId: string
  workflow: LtxPresetRuntimeId
  versionSpec?: LtxVersionCatalogEntry
  ready: Array<{ sceneNumber: number; sceneId: string; kind: 'vocal' | 'instrumental'; genDurationSec: number }>
  blocked: Array<{ sceneNumber: number; sceneId: string; reason: string }>
  warnings?: Array<{ sceneNumber: number; sceneId: string; code: string; message: string }>
  alreadyDone: string[]
  preparedAudioCount: number
  estimate: {
    scenes: number
    vocalScenes: number
    instrumentalScenes: number
    provisioningMinutes: number
    renderMinutes: number
    estimatedGpuMinutes: number
    assumptions: string
    /** Cotação real (somente leitura) da RunPod; nula quando indisponível. */
    gpu: {
      selected: { gpuId: string; memoryGb: number | null; costPerHr: number; availability: string } | null
      alternatives: Array<{ gpuId: string; memoryGb: number | null; costPerHr: number; availability: string }>
      estimatedCostUsd: number | null
      networkVolume: { id: string; name: string; sizeGb: number | null; dataCenter: string | null } | null
      useNetworkVolume: boolean
      error: string | null
    } | null
  }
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
    audioAvailable: boolean
    duration: number
    captions: Array<{ start: number; end: number; text: string }>
    cuts: Array<{
      id: string
      start: number
      end: number
      label: string
      reason?: string
      confidence?: number
      kind?: string
      subtype?: string
      section?: string
      requiresReview?: boolean
      lipSyncEligible?: boolean
      classificationEvidence?: string
      preliminaryPendingP05?: boolean
      subEvents?: MusicSegmentSubEvent[]
      timingSpec?: MusicSegmentTimingSpec
    }>
    lowConfidenceCueCount: number
    musicQualityReport?: MusicQualityControlReport | null
    estimatedBpm?: number | null
    bpmAssessment?: AiStudioBpmAssessment | null
    musicalInterpretation?: AiStudioMusicalInterpretationRecord | null
  } | null
  musicAnalysisProgress?: AiStudioMusicAnalysisProgress | null
  musicStructureReview?: {
    revision: string
    needsConfirmation: boolean
    confirmed: boolean
    edits: MusicStructureEdit[]
  }
  concepts: CreativeConceptProposal[]
  /** Mapa Inteligente de Cobertura Cinematográfica (P05) — fonte de verdade para P06, P07, P08 e Editor. */
  coverageMap?: CoverageMapRecord | null
  researchSources: ResearchReferenceRecord[]
  visualBible: VisualBibleDocument | null
  dependencyGraph: {
    graph: VisualDependencyGraphState
    flowProjectId: string | null
    flowProjectTitle: string | null
    validation: { valid: boolean; topologicalOrder: string[]; issues: Array<{ code: string; message: string }> }
  } | null
  storyboardScenes: AiStudioIpcStoryboardScene[]
  storyboardPlanning?: StoryboardPlanningProgress
  /** Operações atualmente em execução no backend persistente para esta produção (independente da tela aberta). */
  activeOperations?: AiStudioActiveOperationRecord[]
  /** Último estado conhecido de cada etapa executada em background (running, completed ou failed). */
  recentOperationStatuses?: Partial<Record<AiStudioOperationKind, AiStudioActiveOperationRecord>>
  /** Estado persistente de trava do conceito criativo ativo e inventário de artefatos derivados. */
  conceptLock?: AiStudioConceptLockState
  storyboardValidation?: StoryboardValidationReport | null
  storyboardEstimates?: StoryboardProductionEstimates | null
  generationCounters?: RunGenerationCountersReconciliation
  /** Monitoramento financeiro e de recursos da produção (sem tetos artificiais de bloqueio). */
  consumptionSummary?: AiStudioProductionConsumptionSummary
  sceneAssets: AiStudioSceneAssetRecord[]
  approvals: Array<{
    approval: AiStudioApproval
    status: AiStudioApprovalStatus
    ledger: AiStudioIpcApprovalLedger
  }>
  costLedger: AiStudioCostLedgerEntry[]
  asyncJobs: AiStudioIpcAsyncJob[]
  generationReferenceAudits: AiStudioGenerationReferenceAuditRecord[]
  referenceBatch: ReferenceBatchRecord | null
  sceneFrameBatch?: SceneFrameBatchRecord | null
  /** Estado persistido da máquina de fases por produção ("Images First, Videos Second"). */
  storyboardPhaseState?: import('./storyboardPhaseMachine').ProductionStoryboardPhaseState | null
  /** Estado persistido de concorrência controlada (máx. 3) das cenas de vídeo no ComfyUI. */
  comfySceneBatch?: import('./comfySceneBatch').ComfySceneBatchRecord | null
  /** O lote ComfyUI desta produção está de fato rodando agora (vivo no Atlas), não só marcado como rodando no banco. */
  comfyGenerationAlive?: boolean
  memories: AiStudioMemoryItem[]
  editorProject: {
    id: string
    name: string
    version: number
    clipCount: number
    trackCount: number
    updatedAt: string
    /** True quando o usuário fez alterações manuais após a montagem da IA (protegidas contra sobrescrita). */
    hasManualEdits?: boolean
    /** True quando existe snapshot preservado da montagem original feita pela IA. */
    hasAiOriginalSnapshot?: boolean
    /** Data/hora ISO da montagem original da IA. */
    aiOriginalAssembledAt?: string | null
    /** Resumo ao vivo da edição automática progressiva (estados dos slots, cortes musicais e contratos HyperFrames). */
    progressiveSummary?: import('../editor/progressiveEdit').ProgressiveAssemblySummary | null
    validation: {
      valid: boolean
      issues: Array<{ severity: string; code: string; message: string }>
    } | null
  } | null
  /** Preferência efetiva de finalização desta produção. */
  finalizationMode?: AiStudioFinalizationMode
  /** Diretor de edição/pós-produção selecionado para esta produção (independente do provedor de planejamento). */
  editingDirectorProvider?: import('../agents/claude').EditingDirectorProvider
  /** Nível de autonomia criativa do diretor de edição nesta produção. */
  editingDirectorAutonomyMode?: import('../agents/claude').EditingDirectorAutonomyMode
  /** Estado resolvido do diretor de edição (inclui trava contra troca silenciosa de provedor). */
  editingDirectorStatus?: import('../agents/claude').ResolvedEditingDirectorSelection
  /** Próxima etapa real no fluxo desta produção. */
  nextStepLabel?: string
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
  /** Telemetria consolidada da fábrica multiprojeto (Flow + QC + ComfyUI/RunPod + desempenho real). */
  factoryTelemetry?: {
    flowGovernor: {
      capacity: number
      minCapacity: number
      maxCapacity: number
      inFlightCount: number
      waitingCount: number
      providerCooldownUntilMs: number | null
      providerCooldownReason: string | null
      avgWaitMs: number | null
      avgHoldMsImage: number | null
      avgHoldMsVideo: number | null
      transientFailures: number
    }
    productionPipeline: {
      pendingImages: number
      generatingImages: number
      qcEvaluatingImages: number
      approvedImages: number
      regeneratingImages: number
      avgImageSeconds: number | null
      approvedImagesPerHour: number | null
      transientFailuresRecovered: number
    }
    comfyQueue: {
      running: boolean
      activeRunId: string | null
      activePodId: string | null
      reusedPodTransitions: number
      queuedCount: number
      items: Array<{
        id: string
        runId: string
        projectId: string
        projectName?: string
        workflowPreset: string | null
        priority: number
        status: string
        sceneCount: number
      }>
    }
    flowBinding: {
      flowProjectId: string | null
      flowProjectUrl: string | null
      flowProjectTitle: string | null
      accountId: string | null
    } | null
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
        preset: LtxPresetRuntimeId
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
  /** Diagnóstico consolidado de todas as IAs diretoras suportadas (Claude, Codex, Antigravity). */
  aiDirectors?: import('./productionDirectorConfig').AiStudioProviderLiveSummary[]
}

export interface AiStudioProductionCostEstimate {
  runId: string
  workflowPreset: LtxPresetRuntimeId
  performanceScenesPending: number
  performanceScenesDone: number
  brollScenesPending: number
  framesPending: number
  estimatedRunpodUsd: number | null
  estimatedGpuMinutes: number
  gpuLabel: string | null
  gpuCostPerHr: number | null
  estimatedFlowCredits: number
  flowImagePricingStatus: string
  flowVideoPricingStatus: string
  consumedRunpodUsd: number
  reservedRunpodUsd: number
  consumedFlowCredits: number
  reservedFlowCredits: number
  authorization: AiStudioPaidBudgetAuthorization | null
  remainingRunpodUsd: number | null
  remainingFlowCredits: number | null
  requiresBudgetAuthorization: boolean
  budgetLimitReached: boolean
  assumptions: string
}

export interface AiStudioProductionNotificationEvent {
  runId: string
  projectName: string
  kind:
    | 'exported'
    | 'ready_for_review'
    | 'budget_limit_reached'
    | 'awaiting_budget_authorization'
    | 'concept_ready'
    | 'needs_attention'
  title: string
  body: string
  outputPath?: string | null
  editorProjectId?: string | null
  createdAtIso: string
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

export interface ArtistIdentitySummaryCard {
  channelId: string
  stageName: string
  formationType: ArtistFormationType
  hasPermanentProfile: boolean
  hasPrimaryOfficialImage: boolean
  hasPermanentCharacterSheet: boolean
  hasPermanentBandSheet: boolean
  characterSheetExtractedCount: number
  bandSheetExtractedCount: number
  primaryOfficialImagePath: string | null
  permanentCharacterSheetPath: string | null
  permanentBandSheetPath: string | null
  bandMembersCount: number
  instrumentsCount: number
  microphonesCount: number
  readyForPaidGeneration: boolean
  missingMandatoryCount: number
}

export interface ArtistProductionHistoryEntry {
  projectId: string
  projectName: string
  runId: string | null
  productionState: string | null
  createdAt: string
  wardrobeByRole: Record<string, string>
  wardrobeLooks: string[]
  locations: string[]
  decisionsCount: number
  referencesSentCount: number
}

export interface ArtistIdentityWorkspaceSnapshot {
  channel: {
    id: string
    name: string
    description: string
    avatarPath: string
    avatarDataUrl: string | null
    folderPath: string | null
    color: string
    active: boolean
  }
  profile: ArtistIdentityProfile
  readiness: ArtistIdentityReadinessReport
  artistMemories: AiStudioMemoryItem[]
  productionHistory: ArtistProductionHistoryEntry[]
  recentGenerationAudits: AiStudioGenerationReferenceAuditRecord[]
}

export interface SaveArtistIdentityInput {
  artisticMetadata?: import('../creativeEngine/cinematicBookends').ArtisticMetadata
  channelId: string
  stageName: string
  formationType?: ArtistFormationType
  primaryOfficialImagePath?: string | null
  permanentCharacterSheetPath?: string | null
  permanentBandSheetPath?: string | null
  explicitUserCharacterSheetReplace?: boolean
  explicitUserBandSheetReplace?: boolean
  facialReferencePaths?: string[]
  bodyReferencePaths?: string[]
  bandGroupReferencePaths?: string[]
  facialIdentityNotes?: string
  bodyAndAgeNotes?: string
  immutablePhysicalTraits?: string
  distinctiveMarks?: string
  tattoos?: ArtistTattooSpec[]
  musicalIdentity?: ArtistMusicalIdentity
  wardrobePreferences?: ArtistWardrobePreferences
  referenceInstruments?: ArtistEquipmentReference[]
  referenceMicrophones?: ArtistEquipmentReference[]
  bandMembers?: ArtistBandMember[]
  durablePreferences?: string[]
  productionEvaluations?: ArtistProductionEvaluation[]
}

export interface UploadArtistIdentityImageInput {
  channelId: string
  sourceFilePath: string
  role: ArtistReferenceRole
  memberId?: string | null
  equipmentId?: string | null
  label?: string
  explicitUserCharacterSheetReplace?: boolean
  explicitUserBandSheetReplace?: boolean
  /** Quando true (padrão para CharacterSheet e BandSheet), interpreta e extrai os recortes automaticamente logo após o upload. */
  autoInterpretSheet?: boolean
}

export interface InterpretArtistSheetInput {
  channelId: string
  sheetRole: 'character_sheet' | 'band_sheet'
  /** Opcional: dica manual de quantidade de integrantes/ângulos caso a prancha não tenha divisórias visíveis. */
  expectedCount?: number | null
  /** Opcional: ativa análise visual semântica multimodal pela IA escolhida quando conectada para refinar classificações/regiões sem legendas. */
  useSemanticVision?: boolean
  /** Provedor de IA escolhido pelo usuário para a visão semântica (padrão global do Atlas se omitido). */
  provider?: AtlasAiProviderId | null
}

export interface SaveManualSheetCropInput {
  channelId: string
  sheetRole: 'character_sheet' | 'band_sheet'
  cropBox: NormalizedSheetCropBox
  semanticCategory: CharacterSheetSemanticCategory
  label: string
  replaceCropId?: string | null
  memberId?: string | null
}

export interface RemoveExtractedSheetCropInput {
  channelId: string
  sheetRole: 'character_sheet' | 'band_sheet'
  cropId: string
}
