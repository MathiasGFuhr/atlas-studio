import type { CreativeDirectionComparison } from './creativeDirectionComparison'
import type { EditorialOriginalityAudit } from './editorialOriginality'
import type { DirectorTemporalReview } from './directorTemporalReview'
import type { ToolStatus } from '../aiStudio/contracts'
import type { DirectorInstruction } from './directorInstructionTrace'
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
  ProfessionalQcCriteriaScores,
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
  allowFlowNewImages: true,
  allowFlowComplementaryScenes: true,
  allowComfyAdditionalTakes: false,
  allowLocalCustomCompositions: true,
  brollExpansionQuantityMode: 'intelligent',
  brollExpansionCustomCount: null,
}

/** A IA do Editor edita com tudo o que é local ou gratuito. Só o que gasta dinheiro continua sendo escolha do usuário. */
export const EDITOR_ALWAYS_ON_FREEDOM = {
  allowWebResearch: true,
  allowExternalStockMedia: true,
  allowPersonalLibrary: true,
  allowFlowNewImages: true,
  allowFlowComplementaryScenes: true,
  allowLocalCustomCompositions: true,
} as const satisfies Partial<ProductionCreativeFreedomPermissions>

export const EDITOR_ALWAYS_ON_PERMISSIONS = {
  allowWebResearch: true,
  allowStockFootageSearch: true,
  allowStockDownload: true,
  allowPersonalLibrary: true,
  allowCreativeCodeLab: true,
  allowHyperFramesRender: true,
} as const satisfies Partial<OpenCreativeEnginePermissions>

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
  requestId?: string
  outcome?: ToolStatus
  timelineRevision?: number
  previewSha256?: string
  editorProjectId?: string
  previewRange?: { startSec: number; endSec: number }
  previewSampleTimesSec?: number[]
  previewDurationSec?: number
  previewDecodeOk?: boolean
  previewHasAudio?: boolean
  publicReference?: { url: string; title: string; accessMode: string }
  visualEvidence?: boolean
  toolName: string
  status: 'ok' | 'error'
  durationMs: number
  timestamp: string
  summary?: string
  /** Texto pesquisado pelo agente em `stock_search_media`. */
  query?: string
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
  instructions?: DirectorInstruction[]
  timelineChanged?: boolean
  finalPreviewReviewed?: boolean
  temporalReview?: DirectorTemporalReview
  editorialOriginality?: EditorialOriginalityAudit
  audiovisualFormat?: import('./audiovisualFormat').AudiovisualFormatContext
  audiovisualResearch?: { plannedQueries: string[]; executedQueries: string[]; attempts?: import('./stockAndResearch').CinematographicResearchAttempt[] }
  cinematicBookendReview?: {
    previews: Array<{ startSec: number; endSec: number; path: string }>
    attributionText: string
    judgment?: import('./cinematicBookends').CinematicBookendJudgment
    reviewed: boolean
    limitation: string | null
  }
  creativeDirectionComparison?: CreativeDirectionComparison
  /** Revisão lida para as alterações que ainda precisam ser persistidas no editor. */
  editorBaseRevision?: number | null
  /** Permissões efetivamente autorizadas pelo usuário para esta sessão. */
  authorizedPermissions?: OpenCreativeEnginePermissions
  /** Telemetria real do acesso MCP e ferramentas efetivamente invocadas pela IA. */
  mcpTelemetry?: DirectorSessionMcpTelemetry | null
  /** ID de sessão externa do CLI (Claude `sessionId` / Codex `threadId`) para continuidade entre turnos/retomadas. */
  externalSessionId?: string | null
  /** Indica que a timeline foi editada diretamente pelo agente via MCP (`timeline_apply_patch`/`timeline_rollback`), bloqueando sobrescrita pelo Montage Lab. */
  agenticTimelineAuthored?: boolean
  /** Indica que o turno de direção também aplicou mutações em memória (ex.: `colorGradingPlan` ou `operations` do JSON) que precisam ser persistidas no projeto. */
  timelineMutatedInMemory?: boolean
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

export function createEmptyProfessionalQcCriteria(): ProfessionalQcCriteriaScores {
  return {
    musicalFidelity: 0,
    artistIdentity: 0,
    narrativeCoherence: 0,
    editingRhythm: 0,
    spatialContinuity: 0,
    visualContinuity: 0,
    originality: 0,
    naturalness: 0,
    lipSyncIntegrity: 0,
    footageQuality: 0,
    colorGrading: 0,
    legibility: 0,
    effectsQuality: 0,
    emotionalImpact: 0,
    absenceOfExcessiveRepetition: 0,
    absenceOfArtifacts: 0,
    technicalIntegrity: 0,
  }
}

/**
 * Normaliza snapshots persistidos em disco ou emitidos em andamento para garantir
 * conformidade estrita com `CreativeDirectorSessionSnapshot` (incluindo reparo
 * automático de stubs legados sem `qcScorecard.defects`, `mediaPackage.attachedImagePaths`
 * ou `montageExperiment.comparedVariants`).
 */
export function normalizeCreativeDirectorSessionSnapshot(
  raw: CreativeDirectorSessionSnapshot,
): CreativeDirectorSessionSnapshot {
  const startedAt = typeof raw.startedAt === 'string' && raw.startedAt ? raw.startedAt : new Date().toISOString()
  const rawBrief = raw.brief as Partial<CreativeDirectorSessionSnapshot['brief']> | null | undefined
  const rawPhoto = rawBrief?.photographicTreatment
  const defaultGrade = { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 }

  const rawToolkit = raw.toolkitSnapshot as Partial<CreativeToolkitSnapshot> | null | undefined
  const rawSupported = rawToolkit?.supportedFormats
  const toolkitSnapshot: CreativeToolkitSnapshot = {
    generatedAt:
      typeof rawToolkit?.generatedAt === 'string' && rawToolkit.generatedAt
        ? rawToolkit.generatedAt
        : startedAt,
    tools: Array.isArray(rawToolkit?.tools) ? rawToolkit.tools : [],
    mcps: Array.isArray(rawToolkit?.mcps) ? rawToolkit.mcps : [],
    libraries: Array.isArray(rawToolkit?.libraries) ? rawToolkit.libraries : [],
    renderEngines: Array.isArray(rawToolkit?.renderEngines) ? rawToolkit.renderEngines : [],
    externalServices: Array.isArray(rawToolkit?.externalServices) ? rawToolkit.externalServices : [],
    supportedFormats: {
      videoIn: Array.isArray(rawSupported?.videoIn) ? rawSupported.videoIn : [],
      videoOut: Array.isArray(rawSupported?.videoOut) ? rawSupported.videoOut : [],
      alphaOverlay: Array.isArray(rawSupported?.alphaOverlay) ? rawSupported.alphaOverlay : [],
      audioIn: Array.isArray(rawSupported?.audioIn) ? rawSupported.audioIn : [],
      imageIn: Array.isArray(rawSupported?.imageIn) ? rawSupported.imageIn : [],
      timelineInterchange: Array.isArray(rawSupported?.timelineInterchange)
        ? rawSupported.timelineInterchange
        : [],
    },
    visualAnalysis: Array.isArray(rawToolkit?.visualAnalysis) ? rawToolkit.visualAnalysis : [],
    musicAnalysis: Array.isArray(rawToolkit?.musicAnalysis) ? rawToolkit.musicAnalysis : [],
    composition: Array.isArray(rawToolkit?.composition) ? rawToolkit.composition : [],
    mediaGeneration: Array.isArray(rawToolkit?.mediaGeneration) ? rawToolkit.mediaGeneration : [],
    customAdaptersCount:
      typeof rawToolkit?.customAdaptersCount === 'number' && Number.isFinite(rawToolkit.customAdaptersCount)
        ? rawToolkit.customAdaptersCount
        : 0,
  }

  const rawMedia = raw.mediaPackage as Partial<ProviderAdaptiveMediaPackage> | null | undefined
  const mediaPackage: ProviderAdaptiveMediaPackage = {
    provider: rawMedia?.provider ?? raw.providerUsed,
    supportsDirectVideoInput: Boolean(rawMedia?.supportsDirectVideoInput),
    supportsImageFramesInput:
      typeof rawMedia?.supportsImageFramesInput === 'boolean'
        ? rawMedia.supportsImageFramesInput
        : raw.providerUsed !== 'manual',
    aiWatchedRawVideoDirectly: Boolean(rawMedia?.aiWatchedRawVideoDirectly),
    deliveryMode: rawMedia?.deliveryMode ?? 'metadata_only_uninspected',
    epistemicDisclosure: typeof rawMedia?.epistemicDisclosure === 'string' ? rawMedia.epistemicDisclosure : '',
    attachedImagePaths: Array.isArray(rawMedia?.attachedImagePaths) ? rawMedia.attachedImagePaths : [],
    structuredClipSummaries: Array.isArray(rawMedia?.structuredClipSummaries)
      ? rawMedia.structuredClipSummaries
      : [],
  }

  const rawMontage = raw.montageExperiment as Partial<MontageComparisonReport> | null | undefined
  const montageExperiment: MontageComparisonReport = {
    experimentSection: typeof rawMontage?.experimentSection === 'string' ? rawMontage.experimentSection : '',
    comparedVariants: Array.isArray(rawMontage?.comparedVariants) ? rawMontage.comparedVariants : [],
    winnerVariantId:
      typeof rawMontage?.winnerVariantId === 'string' && rawMontage.winnerVariantId
        ? rawMontage.winnerVariantId
        : 'pending',
    selectionRationale: typeof rawMontage?.selectionRationale === 'string' ? rawMontage.selectionRationale : '',
    createdAt: typeof rawMontage?.createdAt === 'string' && rawMontage.createdAt ? rawMontage.createdAt : startedAt,
  }

  const rawQc = raw.qcScorecard as Partial<ProfessionalQcScorecard> | null | undefined
  const rawCriteria =
    rawQc?.criteria && typeof rawQc.criteria === 'object'
      ? (rawQc.criteria as Partial<ProfessionalQcCriteriaScores>)
      : {}
  const baseCriteria = createEmptyProfessionalQcCriteria()
  const mergedCriteria: ProfessionalQcCriteriaScores = { ...baseCriteria }
  for (const key of Object.keys(baseCriteria) as Array<keyof ProfessionalQcCriteriaScores>) {
    const val = rawCriteria[key]
    if (typeof val === 'number' && Number.isFinite(val)) {
      mergedCriteria[key] = val
    }
  }

  const qcScorecard: ProfessionalQcScorecard = {
    approved: Boolean(rawQc?.approved),
    realInspectionPerformed: Boolean(rawQc?.realInspectionPerformed),
    overallScore:
      typeof rawQc?.overallScore === 'number' && Number.isFinite(rawQc.overallScore) ? rawQc.overallScore : 0,
    criteria: mergedCriteria,
    defects: Array.isArray(rawQc?.defects) ? rawQc.defects : [],
    summary: typeof rawQc?.summary === 'string' ? rawQc.summary : '',
  }

  const rawContinuity = raw.continuity as Partial<TimelineVisualContinuityReport> | null | undefined
  const continuity: TimelineVisualContinuityReport = {
    analyzedClipsCount:
      typeof rawContinuity?.analyzedClipsCount === 'number' ? rawContinuity.analyzedClipsCount : 0,
    realMediaInspectedCount:
      typeof rawContinuity?.realMediaInspectedCount === 'number' ? rawContinuity.realMediaInspectedCount : 0,
    continuityScore:
      typeof rawContinuity?.continuityScore === 'number' ? rawContinuity.continuityScore : 100,
    issues: Array.isArray(rawContinuity?.issues) ? rawContinuity.issues : [],
    visualRepetitionRate:
      typeof rawContinuity?.visualRepetitionRate === 'number' ? rawContinuity.visualRepetitionRate : 0,
  }

  return {
    ...raw,
    startedAt,
    brief: {
      briefId: rawBrief?.briefId ?? `brief_${raw.sessionId}`,
      musicName: rawBrief?.musicName ?? raw.projectName ?? '',
      artistName: rawBrief?.artistName ?? raw.artistName ?? 'Atlas Studio',
      visualLanguage: rawBrief?.visualLanguage ?? '',
      emotionalIntent: rawBrief?.emotionalIntent ?? '',
      narrativeStrategy: rawBrief?.narrativeStrategy ?? '',
      editingRhythm: rawBrief?.editingRhythm ?? {
        cadenceDescription: '',
        targetShotDurationSec: { min: 2, max: 5 },
        restraintPreferred: false,
        avoidMechanicalBeatCutting: true,
      },
      photographicTreatment: {
        lookDescription: rawPhoto?.lookDescription ?? '',
        baseColorGrade: rawPhoto?.baseColorGrade ?? { ...defaultGrade },
        climaxColorGrade: rawPhoto?.climaxColorGrade ?? { ...defaultGrade },
        bridgeColorGrade: rawPhoto?.bridgeColorGrade ?? { ...defaultGrade },
      },
      cutBehavior: rawBrief?.cutBehavior ?? '',
      continuityStrategy: rawBrief?.continuityStrategy ?? '',
      graphicElements: rawBrief?.graphicElements ?? {
        approach: '',
        useCustomCodeLab: false,
        useHyperFramesAlpha: false,
        typographyMood: 'editorial_minimal',
        avoidTemplateIds: [],
      },
      openingStrategy: rawBrief?.openingStrategy ?? {
        kind: 'atmospheric_landscape_slow_burn',
        description: '',
      },
      climaxConstruction: rawBrief?.climaxConstruction ?? {
        kind: 'parallel_narrative_convergence',
        description: '',
      },
      endingStrategy: rawBrief?.endingStrategy ?? {
        kind: 'lingering_visual_silence_fade',
        description: '',
      },
      stockMediaNeeds: Array.isArray(rawBrief?.stockMediaNeeds) ? rawBrief.stockMediaNeeds : [],
      flowExpansionOpportunities: Array.isArray(rawBrief?.flowExpansionOpportunities)
        ? rawBrief.flowExpansionOpportunities
        : [],
      researchPrinciplesApplied: Array.isArray(rawBrief?.researchPrinciplesApplied)
        ? rawBrief.researchPrinciplesApplied
        : [],
      memoryDifferentiationNotes: Array.isArray(rawBrief?.memoryDifferentiationNotes)
        ? rawBrief.memoryDifferentiationNotes
        : [],
    },
    toolkitSnapshot,
    mediaPackage,
    continuity,
    montageExperiment,
    qcScorecard,
    researchReferences: Array.isArray(raw.researchReferences) ? raw.researchReferences : [],
    stockProvenance: Array.isArray(raw.stockProvenance) ? raw.stockProvenance : [],
    expansionJobs: Array.isArray(raw.expansionJobs) ? raw.expansionJobs : [],
    customCompositions: Array.isArray(raw.customCompositions) ? raw.customCompositions : [],
    refinementCycles: Array.isArray(raw.refinementCycles) ? raw.refinementCycles : [],
    creativeDecisions: Array.isArray(raw.creativeDecisions) ? raw.creativeDecisions : [],
    improvementsApplied: Array.isArray(raw.improvementsApplied) ? raw.improvementsApplied : [],
    selfHealingEvents: Array.isArray(raw.selfHealingEvents) ? raw.selfHealingEvents : [],
    addedEditorAssets: Array.isArray(raw.addedEditorAssets) ? raw.addedEditorAssets : [],
    activeTools: Array.isArray(raw.activeTools) ? raw.activeTools : [],
    events: Array.isArray(raw.events) ? raw.events : [],
  }
}
