/**
 * Contratos compartilhados (main / preload / renderer) da Sessão do Diretor Criativo
 * do Atlas Studio — Open Creative Engine (Fases 10 e 11).
 */

import type { EditingDirectorAutonomyMode, EditingDirectorProvider } from '../agents/claude'
import type { EditorTimeline } from '../editor/types'
import type { CreativeToolkitSnapshot } from './capabilityRegistry'
import type { ArtistRepetitionDiagnosis, OriginalCinematicDirectionBrief } from './cinematicMemory'
import type { CreativeCodeLabRenderArtifact } from './creativeCodeLab'
import type {
  ProviderAdaptiveMediaPackage,
  RichMusicalEditingMap,
  TimelineVisualContinuityReport,
} from './mediaAndMusicIntelligence'
import type {
  BrollExpansionQuantityMode,
  CinematicExpansionOperationalSummary,
  CinematicExpansionSessionState,
} from './cinematicExpansion'
import type { CreativeMediaExpansionJobRecord } from './mediaExpansionContracts'
import type {
  AutonomousRefinementCycleLog,
  MontageComparisonReport,
  ProfessionalQcScorecard,
} from './montageLabAndDirector'
import type {
  CinematographicResearchReference,
  StockLicenseProvenanceRecord,
  StockSourceId,
} from './stockAndResearch'

/**
 * Permissões de liberdade criativa persistidas por produção (Assistente de Criação & Editor).
 * No modo 100% IA, após concedidas aqui e aprovada a proposta criativa, o diretor opera
 * autonomamente sem pedir confirmação individual a cada pesquisa, download ou composição.
 */
export interface ProductionCreativeFreedomPermissions {
  allowWebResearch: boolean
  allowExternalStockMedia: boolean
  allowPersonalLibrary: boolean
  /** Permissão para criar novos frames/imagens de referência no Google Flow durante a edição. */
  allowFlowNewImages?: boolean
  allowFlowComplementaryScenes: boolean
  allowComfyAdditionalTakes: boolean
  allowLocalCustomCompositions: boolean
  /** Modalidade de quantidade de novos B-rolls (Inteligente / Personalizada / Expansão Criativa Ampla). */
  brollExpansionQuantityMode?: BrollExpansionQuantityMode
  /** Quantidade desejada de novos B-rolls aprovados quando `brollExpansionQuantityMode === 'custom'` (sem teto artificial). */
  brollExpansionCustomCount?: number | null
}

export const DEFAULT_PRODUCTION_CREATIVE_FREEDOM: ProductionCreativeFreedomPermissions = {
  allowWebResearch: false,
  allowExternalStockMedia: true,
  allowPersonalLibrary: true,
  allowFlowNewImages: false,
  allowFlowComplementaryScenes: false,
  allowComfyAdditionalTakes: false,
  allowLocalCustomCompositions: true,
  brollExpansionQuantityMode: 'intelligent',
  brollExpansionCustomCount: null,
}

export interface OpenCreativeEnginePermissions {
  allowWebResearch: boolean
  allowStockFootageSearch: boolean
  allowStockDownload: boolean
  allowPersonalLibrary?: boolean
  allowCreativeCodeLab: boolean
  allowHyperFramesRender: boolean
  allowFlowNewImages?: boolean
  allowFlowExpansion: boolean
  allowComfyExpansion: boolean
  brollExpansionQuantityMode?: BrollExpansionQuantityMode
  brollExpansionCustomCount?: number | null
  flowModalityPolicy?: 'auto' | 'free_only' | 'allow_paid'
  /** No modo 100% IA, executa todo o ciclo pós-proposta sem exigir aprovações individuais. */
  autonomousFullPostProduction: boolean
  maxRefinementCycles?: number
}

export interface CreativeStockActivitySummary {
  availableSources: StockSourceId[]
  queriesExecuted: string[]
  candidatesEvaluated: number
  selectedCount: number
  downloadedCount: number
  deduplicatedCount: number
  /** Quantidade de mídias efetivamente validadas tecnicamente (FFmpeg/imagem). */
  validatedCount?: number
  /** Quantidade de mídias efetivamente importadas como assets no projeto do Editor. */
  importedCount?: number
  /** Quantidade de mídias efetivamente inseridas como clipes na timeline final. */
  usedInTimelineCount?: number
  asyncNonBlocking: boolean
  diagnostics: Array<{ source: StockSourceId; ok: boolean; count: number; note: string }>
}

export interface SelfHealingEventRecord {
  step: string
  errorRecovered: string
  recoveryAction: string
  recoveredAt: string
}

export interface DirectorToolExecutionRecord {
  toolName: string
  status: 'ok' | 'error'
  durationMs: number
  timestamp: string
  summary?: string
}

export interface DirectorSessionMcpTelemetry {
  attached: boolean
  serverName: string
  exposedToolsCount: number
  exposedToolsSample: string[]
  invokedTools: DirectorToolExecutionRecord[]
  reason?: string | null
}

/**
 * Estados operacionais canônicos da Sessão de Direção Cinematográfica Orientada por Prompt
 * (persistidos em disco e refletidos na interface limpa sem porcentagens fictícias).
 */
export type DirectorSessionStageId =
  | 'queued'
  | 'analyzing_music_and_media'
  | 'developing_direction'
  | 'planning_actions'
  | 'searching_external_media'
  | 'importing_external_media'
  | 'submitting_flow_jobs'
  | 'waiting_flow_jobs'
  | 'downloading_flow_media'
  | 'inspecting_new_media'
  | 'editing_timeline'
  | 'applying_color_and_typography'
  | 'creating_custom_visuals'
  | 'rendering_preview'
  | 'reviewing_rendered_result'
  | 'refining_issues'
  | 'completed'
  | 'completed_with_warnings'
  | 'paused_by_user'
  | 'failed'
  | 'cancelled'

export interface DirectorProgressStep {
  id: string
  label: string
  status: 'pending' | 'active' | 'done' | 'warning' | 'failed' | 'skipped'
  detail?: string | null
}

export interface DirectorSessionEventRecord {
  seq: number
  at: string
  kind: 'lifecycle' | 'stage' | 'tool' | 'timeline' | 'warning' | 'error'
  message: string
  toolName?: string
  stage?: DirectorSessionStageId
}

export interface SupervisedDirectorSessionState {
  sessionId: string
  projectId: string
  runId: string | null
  projectName: string
  providerUsed: EditingDirectorProvider
  modelUsed: string | null
  autonomyMode: EditingDirectorAutonomyMode
  status: 'running' | 'completed' | 'paused' | 'failed' | 'cancelled'
  operationalStage: DirectorSessionStageId
  revision: number
  idempotencyKey?: string | null
  externalSessionId?: string | null
  activeTools: string[]
  events: DirectorSessionEventRecord[]
  heartbeatAt: string
  startedAt: string
  updatedAt: string
  completedAt: string | null
  pausedByUser?: boolean
  cancelledByUser?: boolean
  interruptedReason?: string | null
  error?: string | null
  appliedToProject?: boolean
  silentSwitchBlocked?: boolean
  snapshot: CreativeDirectorSessionSnapshot | null
}

export interface CreativeDirectorSessionSnapshot {
  sessionId: string
  projectId: string
  runId: string | null
  projectName: string
  artistId: string
  artistName: string
  providerUsed: EditingDirectorProvider
  modelUsed: string | null
  canonicalModelUsed?: string | null
  costNote?: string | null
  /** Indica explicitamente que o provedor IA escolhido falhou e um fallback local determinístico ocorreu (nunca ocultado). */
  aiProviderFallbackUsed?: boolean
  /** Mensagem sanitizada do erro do provedor IA quando aplicável. */
  aiProviderError?: string | null
  /** Prompt original integral escrito pelo usuário — direção criativa soberana da sessão. */
  userPrompt?: string
  /** Permissões efetivamente autorizadas pelo usuário para esta sessão. */
  authorizedPermissions?: OpenCreativeEnginePermissions
  /** Telemetria real do acesso MCP e ferramentas efetivamente invocadas pela IA. */
  mcpTelemetry?: DirectorSessionMcpTelemetry | null
  /** ID de sessão externa do CLI (Claude `sessionId` / Codex `threadId`) para continuidade entre turnos/retomadas. */
  externalSessionId?: string | null
  /** Indica que a timeline foi editada diretamente pelo agente via MCP (`timeline_apply_patch`/`timeline_rollback`), bloqueando sobrescrita pelo Montage Lab. */
  agenticTimelineAuthored?: boolean
  /** Resumo autoral da direção desenvolvida pela própria IA escolhida. */
  authorialDirectionNote?: string | null
  /** Estado operacional canônico da sessão autônoma. */
  operationalStage?: DirectorSessionStageId
  /** Etapas legíveis em linguagem humana (sem jargão técnico nem barra fictícia). */
  progressSteps?: DirectorProgressStep[]
  pausedByUser?: boolean
  cancelledByUser?: boolean
  /** Revisão monotônica da sessão supervisionada pelo processo principal (G7 / R09). */
  revision?: number
  /** Timestamp do último heartbeat operacional real da sessão. */
  heartbeatAt?: string
  /** Motivo explícito de interrupção/checkpoint (ex.: app_shutdown_checkpointed, recovered_after_unexpected_exit). */
  interruptedReason?: string | null
  /** Ferramentas MCP em execução/observadas durante a sessão. */
  activeTools?: string[]
  /** Trilha cronológica de eventos reais da sessão para re-attach na UI. */
  events?: DirectorSessionEventRecord[]
  autonomyMode: EditingDirectorAutonomyMode
  autonomousModeCleanUi: boolean
  status: 'running' | 'completed' | 'paused' | 'failed' | 'cancelled'
  startedAt: string
  updatedAt?: string
  completedAt: string | null
  brief: OriginalCinematicDirectionBrief
  toolkitSnapshot: CreativeToolkitSnapshot
  musicalMap: RichMusicalEditingMap
  mediaPackage: ProviderAdaptiveMediaPackage
  continuity: TimelineVisualContinuityReport
  memoryDiagnosis: ArtistRepetitionDiagnosis
  researchReferences: CinematographicResearchReference[]
  stockProvenance: StockLicenseProvenanceRecord[]
  stockActivity?: CreativeStockActivitySummary | null
  expansionJobs: CreativeMediaExpansionJobRecord[]
  cinematicExpansionSession?: CinematicExpansionSessionState | null
  cinematicExpansionSummary?: CinematicExpansionOperationalSummary | null
  customCompositions: CreativeCodeLabRenderArtifact[]
  montageExperiment: MontageComparisonReport
  refinementCycles: AutonomousRefinementCycleLog[]
  qcScorecard: ProfessionalQcScorecard
  creativeDecisions: string[]
  improvementsApplied: string[]
  selfHealingEvents: SelfHealingEventRecord[]
  openDirectorPrompt: string
  finalTimeline: EditorTimeline
  addedEditorAssets: Array<{
    assetId: string
    name: string
    sourcePath: string
    kind: 'video' | 'image'
    duration: number
    width: number
    height: number
    fps: number
    hasAlpha: boolean
  }>
}
