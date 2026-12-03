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
  allowFlowComplementaryScenes: boolean
  allowComfyAdditionalTakes: boolean
  allowLocalCustomCompositions: boolean
}

export const DEFAULT_PRODUCTION_CREATIVE_FREEDOM: ProductionCreativeFreedomPermissions = {
  allowWebResearch: false,
  allowExternalStockMedia: true,
  allowPersonalLibrary: true,
  allowFlowComplementaryScenes: false,
  allowComfyAdditionalTakes: false,
  allowLocalCustomCompositions: true,
}

export interface OpenCreativeEnginePermissions {
  allowWebResearch: boolean
  allowStockFootageSearch: boolean
  allowStockDownload: boolean
  allowPersonalLibrary?: boolean
  allowCreativeCodeLab: boolean
  allowHyperFramesRender: boolean
  allowFlowExpansion: boolean
  allowComfyExpansion: boolean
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
  asyncNonBlocking: boolean
  diagnostics: Array<{ source: StockSourceId; ok: boolean; count: number; note: string }>
}

export interface SelfHealingEventRecord {
  step: string
  errorRecovered: string
  recoveryAction: string
  recoveredAt: string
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
  autonomyMode: EditingDirectorAutonomyMode
  autonomousModeCleanUi: boolean
  status: 'running' | 'completed' | 'failed'
  startedAt: string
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
