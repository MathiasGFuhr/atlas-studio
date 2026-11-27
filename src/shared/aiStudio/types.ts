import type { EditorAspect } from '../editor/types'

export type AiStudioRunStatus =
  | 'draft'
  | 'analyzing'
  | 'proposals_ready'
  | 'awaiting_approval'
  | 'planning'
  | 'producing'
  | 'review'
  | 'completed'
  | 'paused'
  | 'cancelled'
  | 'recoverable_error'

/** Máquina de estados persistente da produção (Ordem de Execução §5). */
export type AiStudioProductionState =
  | 'draft'
  | 'analyzing'
  | 'concept_review'
  | 'planning'
  | 'reference_review'
  | 'generating'
  | 'quality_review'
  | 'editing'
  | 'ready_for_review'
  | 'exported'
  | 'paused'
  | 'blocked'
  | 'failed'

export function mapRunStatusToProductionState(status: AiStudioRunStatus): AiStudioProductionState {
  switch (status) {
    case 'draft':
      return 'draft'
    case 'analyzing':
      return 'analyzing'
    case 'proposals_ready':
    case 'awaiting_approval':
      return 'concept_review'
    case 'planning':
      return 'planning'
    case 'producing':
      return 'generating'
    case 'review':
      return 'quality_review'
    case 'completed':
      return 'ready_for_review'
    case 'paused':
      return 'paused'
    case 'cancelled':
      return 'blocked'
    case 'recoverable_error':
      return 'failed'
  }
}

export type AiStudioAutonomyLevel =
  | 'step_by_step'
  | 'concept_and_refs'
  | 'autonomous_bounded'

export type AiStudioProductionFormat =
  | 'ai_decides'
  | 'live_show'
  | 'studio'
  | 'acoustic'
  | 'narrative'
  | 'cinematic'
  | 'hybrid'
  | 'documentary'

export type AiStudioIntervalClass =
  | 'lead_vocal'
  | 'choir'
  | 'instrumental'
  | 'silence_ambience'
  | 'spoken'
  | 'mixed'

export type AiStudioSceneKind = 'vocal_lipsync' | 'broll'

export type ResearchAccessMode = 'visual_inspected' | 'metadata_or_article_verified'

export interface ArtistBandMember {
  id: string
  name: string
  instrument: string
  basePhotoPaths: string[]
  notes?: string
}

export interface ArtistIdentityProfile {
  id: string
  ownerUserId: string
  channelId: string
  stageName: string
  facialIdentityNotes: string
  bodyAndAgeNotes: string
  distinctiveMarks: string
  basePhotoPaths: string[]
  bandMembers: ArtistBandMember[]
  durablePreferences: string[]
  createdAt: string
  updatedAt: string
}

export interface ResearchReferenceRecord {
  id?: string
  title: string
  url: string
  accessedAt: string
  visuallyInspected: boolean
  accessMode?: ResearchAccessMode
  observation: string
  originalAdaptation: string
  untrustedSanitized?: boolean
}

export interface CreativeConceptProposal {
  id: string
  ownerUserId?: string
  runId: string
  projectId: string
  slotIndex: number
  title: string
  artisticConcept?: string
  format: Exclude<AiStudioProductionFormat, 'ai_decides'>
  musicalJustification: string
  summaryScript: string
  locations: string[]
  wardrobeLooks: string[]
  bandParticipation?: string
  microphoneRequirement?: string
  bandAndMicSetup: string
  cinematographyLanguage: string
  artistMovementDirection: string
  lipsyncStrategy?: string
  brollStrategy?: string
  editingStrategy: string
  technicalComplexity?: string
  researchReferences: ResearchReferenceRecord[]
  estimatedResources: {
    vocalScenes: number
    brollScenes: number
    estimatedFlowCredits: number | null
    estimatedGpuMinutes: number | null
  }
  status: 'proposed' | 'approved' | 'rejected' | 'superseded'
  createdAt: string
  updatedAt: string
}

export interface VisualBibleDocument {
  id: string
  ownerUserId?: string
  runId: string
  projectId: string
  version: number
  geographyAndFloorPlan: string
  materialsAndPalette: string[]
  lightingDirection: string
  plausibleOpticsAndFramings: string[]
  wardrobeByRole: Record<string, string>
  stagePositionsRule: string
  cameraRules: string[]
  lockedReferenceIds: string[]
  approvedBy: 'user' | 'delegated_ai' | null
  createdAt: string
}

export interface SceneContinuityState {
  location: string
  subjectPosition: string
  movementDirection: string
  wardrobeKey: string
  propsInHands: string[]
  presentCharacters: string[]
  timeOfDayAndLight: string
  nextExpectedAction?: string
}

export interface AiStudioSceneCard {
  id: string
  runId: string
  projectId: string
  sceneNumber: number
  sceneKind: AiStudioSceneKind
  intervalClass: AiStudioIntervalClass
  requiresLipSync: boolean
  /** Janela exata na montagem final da música (cobre a timeline sem sobras). */
  editStart: number
  editEnd: number
  /** Janela exportada para condicionamento de áudio (inclui margem quando disponível). */
  genStart: number
  genEnd: number
  /** Offset em segundos (editStart - genStart) usado como inPoint no Editor para manter a boca sincronizada. */
  syncOffsetSec: number
  musicalSection: string
  lyricExcerpt: string
  narrativeGoal: string
  observableAction: string
  emotion: string
  cameraPosition: string
  lens: string
  framing: string
  lighting: string
  cameraMotion: string
  initialState: SceneContinuityState
  finalState: SceneContinuityState
  referenceTags: string[]
  flowPrompt: string
  ltxPrompt: string
  veoPrompt: string
  status: 'planned' | 'validated' | 'generating' | 'review_needed' | 'approved' | 'failed'
  createdAt: string
  updatedAt: string
}

export interface AiStudioApproval {
  id: string
  ownerUserId: string
  runId: string
  projectId: string
  conceptId: string | null
  scope:
    | 'concept_only'
    | 'concept_and_planning'
    | 'references_only'
    | 'paid_generation'
    | 'full_pipeline'
  allowPaidGeneration: boolean
  maxFlowCredits: number | null
  maxRunpodUsd: number | null
  maxReferences?: number | null
  maxGeneratedImages?: number | null
  maxVeoVideos?: number | null
  maxComfyJobs?: number | null
  /** Modalidade experimental restrita (§2.1): desligada por padrão em projetos normais. */
  allowPilotQcDelegation?: boolean
  allowedReferenceIds?: string[]
  maxRetriesPerScene: number
  allowedTools: string[]
  approvedBy: 'user' | 'delegated_ai'
  createdAt: string
  revokedAt: string | null
  /** Expiração opcional (ISO). Autorização expirada não permite novas submissões nem novas reservas. */
  expiresAt?: string | null
  /** Quem revogou (sempre o usuário autenticado dono da autorização). */
  revokedBy?: string | null
  revokeReason?: string | null
  /** Autorização anterior revogada atomicamente ao criar esta (evita sobreposição de permissões/orçamentos). */
  supersedesApprovalId?: string | null
}

/** Estado derivado de uma autorização financeira. `revoked` e `expired` têm precedência sobre `exhausted`. */
export type AiStudioApprovalStatus = 'active' | 'exhausted' | 'expired' | 'revoked'

export interface AiStudioRun {
  id: string
  ownerUserId: string
  projectId: string
  channelId: string | null
  trackId: string | null
  sunoStyle: string
  userCreativeNotes: string
  requestedFormat: AiStudioProductionFormat
  aspectRatio: EditorAspect
  autonomyLevel: AiStudioAutonomyLevel
  requestedBrollCount: number | null
  status: AiStudioRunStatus
  productionState?: AiStudioProductionState
  lipsyncWorkflowPreset?: string
  imageModel?: string
  brollModel?: string
  officialLyrics?: string
  language?: string
  pilotMode?: boolean
  editorProjectId?: string | null
  approvedConceptId: string | null
  activeVisualBibleVersion: number | null
  knowledgeBundleHash: string | null
  workspaceFolderPath: string | null
  lastCheckpointStep: string | null
  agentConversationId: string | null
  errorMessage: string | null
  createdAt: string
  updatedAt: string
}

export type AiStudioSceneAssetRole = 'frame_image' | 'lipsync_video' | 'broll_video' | 'preview_export'

export interface AiStudioSceneAssetRecord {
  id: string
  ownerUserId: string
  projectId: string
  runId: string
  sceneNumber: number
  sceneId: string
  assetRole: AiStudioSceneAssetRole
  version: number
  localPath: string
  relativePath: string | null
  sha256: string
  fileSize: number
  mimeType: string
  width: number | null
  height: number | null
  durationSec: number | null
  fps: number | null
  provider: string
  modelUsed: string | null
  externalJobId: string | null
  promptUsed: string
  creditsUsed: number | null
  usdUsed: number | null
  sourceOrigins: Array<Record<string, unknown>>
  qcReport: Record<string, unknown> | null
  approvalStatus: 'pending' | 'approved' | 'rejected'
  pilotQcAccepted: boolean
  lockedByHuman: boolean
  createdAt: string
  updatedAt: string
}

export type PersonalMemoryScope = 'user' | 'artist' | 'project'
export type PersonalMemoryStatus = 'candidate' | 'confirmed' | 'dismissed' | 'deleted'

export interface AiStudioMemoryItem {
  id: string
  ownerUserId: string
  scope: PersonalMemoryScope
  channelId: string | null
  projectId: string | null
  category: string
  memoryKey: string
  memoryValue: Record<string, unknown>
  sourceKind: 'explicit_feedback' | 'approval_decision' | 'rejection_decision' | 'manual_edit'
  sourceRefId: string | null
  status: PersonalMemoryStatus
  userReviewedAt: string | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface AiStudioDecisionEvent {
  id: string
  ownerUserId: string
  projectId: string
  runId: string | null
  channelId: string | null
  targetKind:
    | 'concept'
    | 'visual_bible'
    | 'scene'
    | 'prompt'
    | 'timeline'
    | 'reference'
    | 'memory_item'
    | 'approval'
  targetId: string
  decision: 'approved' | 'rejected' | 'manual_edit' | 'revision_requested' | 'revoked'
  reason: string
  diff: Record<string, unknown>
  actor: 'user' | 'delegated_ai'
  createdAt: string
}

export type CostLedgerStatus =
  | 'reserved'
  | 'committed'
  | 'released'
  | 'uncertain_needs_reconciliation'

export interface AiStudioCostLedgerEntry {
  id: string
  ownerUserId: string
  projectId: string
  runId: string
  approvalId: string
  requestId: string
  toolName: string
  sceneNumber: number | null
  referenceId?: string | null
  generatedImagesCount?: number
  generatedVideosCount?: number
  comfyJobsCount?: number
  providerQuotedCredits?: number | null
  metadata?: Record<string, unknown>
  status: CostLedgerStatus
  isMock: boolean
  reservedCredits: number
  reservedUsd: number
  actualCredits: number | null
  actualUsd: number | null
  providerJobId: string | null
  errorCode: string | null
  createdAt: string
  updatedAt: string
}

export const AI_STUDIO_SUBDIRS = [
  '01_Audio',
  '02_Legendas',
  '03_Direcao',
  '04_Referencias',
  '05_Prompts',
  '06_Imagens',
  '07_Videos',
  '08_Editor',
  '09_Exportacao',
  '10_Controle',
] as const

export type AiStudioSubdir = (typeof AI_STUDIO_SUBDIRS)[number]
