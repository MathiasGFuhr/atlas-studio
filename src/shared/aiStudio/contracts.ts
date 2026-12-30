import { CinematicBookendPlanSchema } from '../creativeEngine/cinematicBookends'
import { z } from 'zod'

export type ToolStatus =
  | 'ok'
  | 'accepted'
  | 'needs_approval'
  | 'conflict'
  | 'auth_expired'
  | 'retryable_error'
  | 'fatal_error'

export interface ToolArtifactDescriptor {
  id: string
  role: string
  relativePath: string
  sha256: string
}

export interface ToolCostSummary {
  estimatedCredits?: number | null
  confirmedCredits?: number | null
  estimatedUsd?: number | null
  confirmedUsd?: number | null
  cumulativeReservedCredits?: number | null
  cumulativeReservedUsd?: number | null
  mock?: boolean
}

export interface McpImageContentBlock {
  mimeType: 'image/jpeg' | 'image/png'
  dataBase64: string
  label?: string
}

export interface ToolResultEnvelope<T = unknown> {
  status: ToolStatus
  requestId: string
  data?: T
  jobId?: string
  artifacts?: ToolArtifactDescriptor[]
  warnings?: string[]
  error?: { code: string; message: string }
  cost?: ToolCostSummary
  /** Imagens reais emitidas pelo servidor MCP como blocos `{ type: 'image', data, mimeType }` (G4 / A05). */
  mcpImages?: McpImageContentBlock[]
}

export const ToolCallMetaSchema = z.object({
  projectId: z.string().trim().min(1),
  requestId: z.string().trim().min(4).max(160),
  ownerUserId: z.string().trim().min(1).default('local_default'),
  expectedVersion: z.number().int().positive().optional(),
  authorizationId: z.string().trim().min(1).optional(),
})

export type ToolCallMeta = z.infer<typeof ToolCallMetaSchema>

export const GetProjectInputSchema = z.object({
  projectId: z.string().trim().min(1),
  ownerUserId: z.string().trim().min(1).default('local_default'),
})

export const ListArtistsInputSchema = z.object({
  query: z.string().trim().optional(),
  ownerUserId: z.string().trim().min(1).default('local_default'),
})

export const GetArtistReferencesInputSchema = z.object({
  channelId: z.string().trim().min(1),
  ownerUserId: z.string().trim().min(1).default('local_default'),
})

export const GetArtistHistoryInputSchema = z.object({
  channelId: z.string().trim().min(1),
  excludeProjectId: z.string().trim().optional(),
  ownerUserId: z.string().trim().min(1).default('local_default'),
})

export const AnalyzeMusicTrackInputSchema = z.object({
  projectId: z.string().trim().min(1),
  trackId: z.string().trim().optional(),
})

export const ResearchReferenceItemSchema = z.object({
  title: z.string().trim().min(2),
  url: z.string().trim().url(),
  accessedAt: z.string().trim().min(4),
  visuallyInspected: z.boolean(),
  accessMode: z
    .enum(['visual_inspected', 'metadata_or_article_verified'])
    .optional(),
  observation: z.string().trim().min(5),
  originalAdaptation: z.string().trim().min(5),
})

export const SaveResearchSourcesInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  sources: z.array(ResearchReferenceItemSchema).min(1),
})

export const SaveCreativeConceptInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  slotIndex: z.number().int().min(1).max(10),
  title: z.string().trim().min(2).max(200),
  artisticConcept: z.string().trim().optional(),
  format: z.enum([
    'live_show',
    'studio',
    'acoustic',
    'narrative',
    'cinematic',
    'hybrid',
    'documentary',
  ]),
  musicalJustification: z.string().trim().min(10),
  summaryScript: z.string().trim().min(10),
  locations: z.array(z.string().trim().min(1)).min(1),
  wardrobeLooks: z.array(z.string().trim().min(1)).min(1),
  bandParticipation: z.string().trim().optional(),
  microphoneRequirement: z.string().trim().optional(),
  bandAndMicSetup: z.string().trim().default(''),
  cinematographyLanguage: z.string().trim().min(3),
  artistMovementDirection: z.string().trim().min(3),
  lipsyncStrategy: z.string().trim().optional(),
  brollStrategy: z.string().trim().optional(),
  editingStrategy: z.string().trim().min(3),
  technicalComplexity: z.string().trim().optional(),
  researchReferences: z.array(ResearchReferenceItemSchema).default([]),
  estimatedResources: z.object({
    vocalScenes: z.number().int().nonnegative(),
    brollScenes: z.number().int().nonnegative(),
    estimatedFlowCredits: z.number().nonnegative().nullable().default(null),
    estimatedGpuMinutes: z.number().nonnegative().nullable().default(null),
  }),
  creativeDossier: z
    .object({
      centralThesis: z.string(),
      cinematographicIdentity: z.string(),
      venueAndArchitecture: z.string(),
      scenography: z.string(),
      lightingDirection: z.string(),
      audiencePlan: z.object({
        sizeAndProfile: z.string(),
        positioning: z.string(),
        stageAudienceRelation: z.string(),
        audienceLighting: z.string(),
        naturalReactions: z.string(),
        peakMoments: z.string(),
        cameraPerspectives: z.string(),
        spatialContinuity: z.string(),
        audioIntegrityNote: z.string(),
      }),
      singerPerformanceArc: z.string(),
      bandLineupReconciliation: z.string(),
      narrativePossibilities: z.string(),
      actStructure: z.object({
        intro: z.string(),
        development: z.string(),
        climax: z.string(),
        outro: z.string(),
      }),
      coverageIntentForP05: z.object({
        singerSinging: z.string(),
        singerSpeaking: z.string(),
        bandFocus: z.string(),
        audiencePresence: z.string(),
        narrativeAndBroll: z.string(),
        emotionalContinuity: z.string(),
      }),
      technicalChallenges: z.string(),
      productionViability: z.string(),
      cinematicEditingPotential: z.string(),
      preliminaryEstimateNote: z.string(),
    })
    .optional(),
  authorialProvenance: z
    .object({
      provider: z.string(),
      requestedModel: z.string().nullable(),
      canonicalModel: z.string().nullable(),
      effort: z.string().nullable(),
      executedAt: z.string(),
      durationMs: z.number(),
      promptSha256: z.string(),
      rawResponseSha256: z.string(),
      cacheKey: z.string(),
      cacheHit: z.boolean(),
      rawAudioSent: z.literal(false),
      imagesSent: z.literal(false),
      webResearchExecuted: z.boolean(),
      atlasPostProcessingChanges: z.array(z.string()),
    })
    .optional(),
})

export const CheckCreativeOriginalityInputSchema = z.object({
  projectId: z.string().trim().min(1),
  runId: z.string().trim().optional(),
  channelId: z.string().trim().optional(),
  ownerUserId: z.string().trim().min(1).default('local_default'),
  includeSupersededInCurrentRun: z.boolean().default(true),
  title: z.string().trim().min(2),
  format: z.enum([
    'live_show',
    'studio',
    'acoustic',
    'narrative',
    'cinematic',
    'hybrid',
    'documentary',
  ]),
  artisticConcept: z.string().trim().optional(),
  summaryScript: z.string().trim().min(10),
  locations: z.array(z.string().trim().min(1)).min(1),
  wardrobeLooks: z.array(z.string().trim().min(1)).min(1),
  bandParticipation: z.string().trim().optional(),
  artistMovementDirection: z.string().trim().min(3),
  brollStrategy: z.string().trim().optional(),
  researchReferences: z.array(ResearchReferenceItemSchema).default([]),
})

export const SaveVisualBibleInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  visualConceptSummary: z.string().trim().optional(),
  geographyAndFloorPlan: z.string().trim().min(5),
  materialsAndPalette: z.array(z.string().trim().min(1)).min(1),
  lightingDirection: z.string().trim().min(3),
  plausibleOpticsAndFramings: z.array(z.string().trim().min(1)).min(1),
  wardrobeByRole: z.record(z.string(), z.string()),
  microphoneSpec: z.string().trim().optional(),
  instrumentsAndLineupNote: z.string().trim().optional(),
  stagePositionsRule: z.string().trim().default(''),
  cameraRules: z.array(z.string().trim().min(1)).default([]),
  continuityRules: z.array(z.string().trim().min(1)).optional(),
  estimatedReferenceCreditsTotal: z.number().nonnegative().nullable().optional(),
  plannedReferencesCount: z.number().int().nonnegative().optional(),
  p06Dossier: z.record(z.string(), z.unknown()).nullable().optional(),
  lockedReferenceIds: z.array(z.string().trim().min(1)).default([]),
})

export const LockReferenceInputSchema = ToolCallMetaSchema.extend({
  referenceId: z.string().trim().min(1),
  locked: z.boolean().default(true),
  /**
   * Aprovação visual HUMANA explícita no Motor de Dependências Visuais: marca a referência como `approved` + `locked`.
   * Exige `runId` e `humanApprovalNote` (nota de autorização do usuário). Nunca deve ser usada pela IA por conta própria.
   */
  approveInDependencyGraph: z.boolean().default(false),
  runId: z.string().trim().min(1).optional(),
  humanApprovalNote: z.string().trim().min(5).optional(),
  approvalMode: z.enum(['approved', 'approved_with_aesthetic_caveats']).optional(),
  aestheticCaveats: z.array(z.string().trim().min(1)).optional(),
  allowRevisionOverride: z.boolean().optional(),
})

export const PreviewCutPlanInputSchema = z.object({
  projectId: z.string().trim().min(1),
  trackId: z.string().trim().optional(),
  minCutSec: z.number().min(3).max(60).default(5),
  targetCutSec: z.number().min(4).max(90).nullable().optional(),
  maxCutSec: z.number().min(4).max(90).default(14),
  generationMarginSec: z.number().min(0).max(3).default(1),
  cutDurationMode: z.enum(['intelligent', 'custom']).optional(),
  workflowFps: z.number().int().min(12).max(60).optional(),
  workflowPaddingSec: z.number().int().min(0).max(5).optional(),
  workflowCatalogMaxSec: z.number().min(4).max(90).nullable().optional(),
})

export const CreateAudioCutsInputSchema = ToolCallMetaSchema.extend({
  trackId: z.string().trim().min(1),
  format: z.enum(['mp3', 'wav']).default('mp3'),
  cuts: z
    .array(
      z.object({
        sceneNumber: z.number().int().positive(),
        label: z.string().trim().min(1),
        intervalClass: z.enum([
          'lead_vocal',
          'spoken',
          'choir',
          'vocalization',
          'instrumental',
          'breath',
          'pause',
          'silence_ambience',
          'transition',
          'mixed',
          'uncertain',
        ]),
        requiresLipSync: z.boolean(),
        editStart: z.number().nonnegative(),
        editEnd: z.number().positive(),
        editDuration: z.number().positive(),
        genStart: z.number().nonnegative(),
        genEnd: z.number().positive(),
        genDuration: z.number().positive(),
        availablePreMarginSec: z.number().nonnegative().optional(),
        availablePostMarginSec: z.number().nonnegative().optional(),
        appliedPreMarginSec: z.number().nonnegative().optional(),
        appliedPostMarginSec: z.number().nonnegative().optional(),
        syncOffsetSec: z.number().nonnegative(),
        editorialLyricExcerpt: z.string().optional(),
        generationMarginLyrics: z
          .object({
            preMarginWindowSec: z.tuple([z.number(), z.number()]),
            preMarginLyricBleed: z.string(),
            postMarginWindowSec: z.tuple([z.number(), z.number()]),
            postMarginLyricBleed: z.string(),
          })
          .optional(),
        lyricExcerpt: z.string().default(''),
        confidence: z.number().min(0).max(1).default(0.85),
        needsHumanReview: z.boolean().optional(),
        reason: z.string().default(''),
      }),
    )
    .min(1),
})

export const AlignLyricsInputSchema = z.object({
  projectId: z.string().trim().min(1),
  trackId: z.string().trim().optional(),
  officialLyrics: z.string().optional(),
})

export const ValidateScenePromptsInputSchema = z.object({
  projectId: z.string().trim().min(1),
  format: z
    .enum([
      'live_show',
      'studio',
      'acoustic',
      'narrative',
      'cinematic',
      'hybrid',
      'documentary',
    ])
    .default('cinematic'),
  linkedTagNames: z.array(z.string().trim().min(1)).default([]),
  scenes: z
    .array(
      z.object({
        sceneNumber: z.number().int().positive(),
        sceneKind: z.enum(['vocal_lipsync', 'broll']),
        requiresLipSync: z.boolean(),
        performanceMode: z.enum(['vocal_lipsync', 'instrumental_performance', 'broll']).optional(),
        observableAction: z.string().trim().min(3),
        framing: z.string().trim().min(2),
        cameraMotion: z.string().trim().min(2),
        lyricExcerpt: z.string().default(''),
        flowPrompt: z.string().default(''),
        ltxPrompt: z.string().default(''),
        veoPrompt: z.string().default(''),
      }),
    )
    .min(1),
})

export const SaveControlArtifactInputSchema = ToolCallMetaSchema.extend({
  subdir: z
    .enum([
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
    ])
    .default('10_Controle'),
  fileName: z.string().trim().min(3).max(120),
  payload: z.record(z.string(), z.unknown()),
})

export const ListMemoryItemsInputSchema = z.object({
  ownerUserId: z.string().trim().min(1).default('local_default'),
  scope: z.enum(['user', 'artist', 'project']).optional(),
  channelId: z.string().trim().optional(),
  projectId: z.string().trim().optional(),
  includeCandidates: z.boolean().default(true),
})

export const RecordFeedbackMemoryInputSchema = ToolCallMetaSchema.extend({
  scope: z.enum(['user', 'artist', 'project']),
  channelId: z.string().trim().optional(),
  category: z.string().trim().min(2).max(80),
  memoryKey: z.string().trim().min(2).max(120),
  memoryValue: z.record(z.string(), z.unknown()),
  sourceKind: z
    .enum(['explicit_feedback', 'approval_decision', 'rejection_decision', 'manual_edit'])
    .default('explicit_feedback'),
  sourceRefId: z.string().trim().optional(),
  autoConfirm: z.boolean().default(false),
})

export const ReviewMemoryItemInputSchema = z.object({
  requestId: z.string().trim().min(4).max(160),
  ownerUserId: z.string().trim().min(1).default('local_default'),
  memoryId: z.string().trim().min(1),
  decision: z.enum(['confirmed', 'dismissed', 'deleted']),
  updatedMemoryValue: z.record(z.string(), z.unknown()).optional(),
  version: z.string().trim().optional(),
  origin: z.string().trim().optional(),
  humanAuthorization: z.string().trim().optional(),
  projectId: z.string().trim().optional(),
  runId: z.string().trim().optional(),
  channelId: z.string().trim().optional(),
})

export const ApproveConceptForPlanningInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  conceptId: z.string().trim().min(1),
  humanAuthorizationNote: z.string().trim().min(5),
})

export const SaveTextArtifactInputSchema = ToolCallMetaSchema.extend({
  subdir: z.enum([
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
  ]),
  fileName: z.string().trim().min(3).max(160),
  content: z.string().min(1),
})

export const StoryboardSceneItemSchema = z.object({
  sceneId: z.string().trim().min(2),
  sceneNumber: z.number().int().positive(),
  sceneKind: z.enum(['vocal_lipsync', 'broll']),
  intervalClass: z
    .enum(['lead_vocal', 'choir', 'instrumental', 'silence_ambience', 'spoken', 'mixed'])
    .default('lead_vocal'),
  requiresLipSync: z.boolean(),
  editStartSec: z.number().nonnegative(),
  editEndSec: z.number().positive(),
  editDurationSec: z.number().positive(),
  genStartSec: z.number().nonnegative(),
  genEndSec: z.number().positive(),
  genDurationSec: z.number().positive(),
  syncOffsetSec: z.number().nonnegative(),
  songExcerpt: z.string().default(''),
  narrativeFunction: z.string().trim().min(3),
  emotionalFunction: z.string().trim().optional(),
  charactersPresent: z.array(z.string().trim()).default([]),
  plannedReferences: z.array(z.string().trim()).default([]),
  referenceStatus: z.literal('planned').default('planned'),
  location: z.string().trim().min(2),
  wardrobe: z.string().trim().min(2),
  initialState: z.string().trim().min(2),
  finalState: z.string().trim().min(2),
  physicalAction: z.string().trim().min(3),
  emotionalExpression: z.string().trim().min(2),
  framing: z.string().trim().min(2),
  lens: z.string().trim().min(2),
  cameraPosition: z.string().trim().min(2),
  cameraDistance: z.string().trim().optional(),
  cameraMotivation: z.string().trim().optional(),
  cameraMotion: z.string().trim().min(2),
  displacementDirection: z.string().trim().optional(),
  singerPosition: z.string().trim().optional(),
  charactersPosition: z.string().trim().optional(),
  lightingDirection: z.string().trim().min(2),
  continuityWithPrevious: z.string().trim().optional(),
  continuityStrategy: z.string().trim().min(2),
  preparationForNext: z.string().trim().optional(),
  timelinePositionDescription: z.string().trim().min(2),
  targetEngine: z.enum(['comfyui_ltx_2_3', 'google_flow_veo3']),
  engineFeasibilityNotes: z.string().trim().optional(),
  flowPrompt: z.string().default(''),
  ltxPrompt: z.string().default(''),
  veoPrompt: z.string().default(''),
  promptStatus: z
    .enum(['provisional_pending_reference_render', 'planned_text_only'])
    .default('provisional_pending_reference_render'),
})

export const SaveStoryboardScenesInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  scenes: z.array(StoryboardSceneItemSchema).min(1),
})

export const PrepareEditorPlaceholderTimelineInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  trackId: z.string().trim().min(1),
  projectTitle: z.string().trim().min(2),
  openingTitleText: z.string().trim().default('Barulho Que Ele Fez — Daniel de Jesus'),
  closingCreditText: z
    .string()
    .trim()
    .default('Que eu saiba reconhecer o amor que ainda posso agradecer'),
  colorGradingLook: z
    .string()
    .trim()
    .default('Natural Documentary Warm Ochre & Cool Dusk 24fps (No HDR Glow)'),
  watermarkLabel: z.string().trim().default('Daniel de Jesus · Placeholder Preview'),
  exportResolution: z.union([z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]).default(1080),
  captions: z
    .array(
      z.object({
        start: z.number().nonnegative(),
        end: z.number().positive(),
        text: z.string().trim().min(1),
      }),
    )
    .default([]),
  vocalCuts: z
    .array(
      z.object({
        sceneId: z.string().trim().min(1),
        sceneNumber: z.number().int().positive(),
        label: z.string().trim().min(1),
        editStartSec: z.number().nonnegative(),
        editEndSec: z.number().positive(),
        genDurationSec: z.number().positive(),
        syncOffsetSec: z.number().nonnegative(),
        transitionOutType: z.enum(['cut', 'dissolve']).default('cut'),
        transitionDurationSec: z.number().nonnegative().max(2).default(0),
      }),
    )
    .min(1),
  brollOverlays: z
    .array(
      z.object({
        sceneId: z.string().trim().min(1),
        sceneNumber: z.number().int().positive(),
        label: z.string().trim().min(1),
        timelineStartSec: z.number().nonnegative(),
        durationSec: z.number().positive(),
        inPointSec: z.number().nonnegative().default(0),
        fadeInSec: z.number().nonnegative().max(2.5).default(0.35),
        fadeOutSec: z.number().nonnegative().max(2.5).default(0.35),
      }),
    )
    .default([]),
})

export const PaidGenerationGateInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  sceneNumber: z.number().int().positive().optional(),
  referenceId: z.string().trim().min(1).optional(),
  estimatedCredits: z.number().nonnegative().optional(),
  estimatedUsd: z.number().nonnegative().optional(),
  mockMode: z.boolean().default(false),
  simulateTransportTimeoutAfterDispatch: z.boolean().default(false),
  payload: z.record(z.string(), z.unknown()).default({}),
})

export const AuthorizePaidReferenceStageInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  conceptId: z.string().trim().min(1).optional(),
  scope: z.enum(['references_only', 'paid_generation', 'full_pipeline']).default('references_only'),
  maxReferences: z.number().int().nonnegative().max(32),
  maxGeneratedImages: z.number().int().nonnegative().max(72),
  maxFlowCredits: z.number().nonnegative(),
  maxVeoVideos: z.number().int().nonnegative().max(24).optional(),
  maxComfyJobs: z.number().int().nonnegative().max(48).optional(),
  maxRunpodUsd: z.number().nonnegative().default(0),
  allowPilotQcDelegation: z.boolean().default(false),
  allowedReferenceIds: z.array(z.string().trim().min(1)).default([]),
  allowedTools: z.array(z.string().trim().min(1)).default(['flow_generate_image']),
  humanAuthorizationNote: z.string().trim().min(5),
  /** Autorização anterior a revogar ATOMICAMENTE antes de criar esta (evita sobreposição de permissões e orçamentos). */
  supersedesApprovalId: z.string().trim().min(1).optional(),
  /** Expiração opcional (ISO 8601). */
  expiresAt: z.string().trim().min(10).optional(),
})

export const RecordPilotQcAcceptanceInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  referenceId: z.string().trim().min(1),
  authorizationId: z.string().trim().min(1).optional(),
  version: z.number().int().positive(),
  sha256: z.string().trim().min(16),
  criticalDefects: z.number().int().nonnegative(),
  qcReportPath: z.string().trim().min(3),
  notes: z.string().trim().min(5),
  delegateName: z.string().trim().min(2).default('atlas_autonomous_pilot_qc'),
})

export const RevokeFinancialAuthorizationInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  approvalId: z.string().trim().min(1),
  /** Motivo da revogação, em linguagem do usuário (auditável). */
  reason: z.string().trim().min(5),
})

export const InitVisualDependencyGraphInputSchema = ToolCallMetaSchema.extend({
  runId: z.string().trim().min(1),
  channelId: z.string().trim().min(1),
})

export const GetVisualDependencyGraphInputSchema = z.object({
  projectId: z.string().trim().min(1),
  runId: z.string().trim().min(1),
  ownerUserId: z.string().trim().min(1).default('local_default'),
})

export const ReconcileExternalJobInputSchema = ToolCallMetaSchema.extend({
  targetRequestId: z.string().trim().min(4),
  providerOutcome: z.enum(['completed_and_billed', 'never_received_by_provider']),
  actualCredits: z.number().nonnegative().optional(),
  actualUsd: z.number().nonnegative().optional(),
  providerJobId: z.string().trim().optional(),
  runId: z.string().trim().optional(),
  recoveredArtifactSourcePath: z.string().trim().optional(),
  recoveredRemoteMediaId: z.string().trim().optional(),
  reconciliationNote: z.string().trim().optional(),
})

const EditorClipColorGradeSchema = z
  .object({
    exposure: z.number().min(-1.5).max(1.5).optional(),
    contrast: z.number().min(0.5).max(1.8).optional(),
    saturation: z.number().min(0).max(2.2).optional(),
    temperature: z.number().min(3200).max(9500).optional(),
    brightness: z.number().min(-0.4).max(0.4).optional(),
    gamma: z.number().min(0.5).max(1.8).optional(),
    shadows: z
      .object({
        r: z.number().min(-0.3).max(0.3),
        g: z.number().min(-0.3).max(0.3),
        b: z.number().min(-0.3).max(0.3),
      })
      .optional(),
    highlights: z
      .object({
        r: z.number().min(-0.3).max(0.3),
        g: z.number().min(-0.3).max(0.3),
        b: z.number().min(-0.3).max(0.3),
      })
      .optional(),
    lookName: z.string().trim().max(120).nullable().optional(),
  })
  .strict()

export const TimelinePatchActionSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('place_synced_vocal_clip'),
    assetId: z.string().trim().min(1),
    editStart: z.number().nonnegative(),
    editEnd: z.number().positive(),
    syncOffsetSec: z.number().nonnegative().default(0),
    lockClip: z.boolean().default(false),
  }),
  z.object({
    op: z.literal('place_broll_overlay'),
    assetId: z.string().trim().min(1),
    start: z.number().nonnegative(),
    duration: z.number().positive(),
    inPoint: z.number().nonnegative().default(0),
    fadeIn: z.number().nonnegative().max(3).default(0),
    fadeOut: z.number().nonnegative().max(3).default(0),
  }),
  z.object({
    op: z.literal('set_clip_lock'),
    clipId: z.string().trim().min(1),
    locked: z.boolean(),
  }),
  z.object({
    op: z.literal('replace_clip_asset'),
    clipId: z.string().trim().min(1),
    newAssetId: z.string().trim().min(1),
    inPoint: z.number().nonnegative().optional(),
  }),
  z.object({
    op: z.literal('insert_clip'),
    assetId: z.string().trim().min(1),
    trackId: z.string().trim().min(1).optional(),
    start: z.number().nonnegative(),
    inPoint: z.number().nonnegative().default(0),
    outPoint: z.number().positive(),
    fadeIn: z.number().nonnegative().max(4).optional(),
    fadeOut: z.number().nonnegative().max(4).optional(),
    scale: z.number().min(0.1).max(4).optional(),
    opacity: z.number().min(0).max(1).optional(),
    fit: z.enum(['cover', 'contain']).optional(),
    muted: z.boolean().optional(),
    volume: z.number().min(0).max(2).optional(),
    colorGrade: EditorClipColorGradeSchema.nullable().optional(),
  }),
  z.object({
    op: z.literal('move_clip'),
    clipId: z.string().trim().min(1),
    start: z.number().nonnegative(),
    trackId: z.string().trim().min(1).optional(),
  }),
  z.object({
    op: z.literal('trim_clip'),
    clipId: z.string().trim().min(1),
    start: z.number().nonnegative().optional(),
    inPoint: z.number().nonnegative().optional(),
    outPoint: z.number().positive().optional(),
  }),
  z.object({
    op: z.literal('split_clip'),
    clipId: z.string().trim().min(1),
    atTimeSec: z.number().positive(),
  }),
  z.object({
    op: z.literal('delete_clip'),
    clipId: z.string().trim().min(1),
  }),
  z.object({
    op: z.literal('set_color_grade'),
    clipId: z.string().trim().min(1),
    colorGrade: EditorClipColorGradeSchema.nullable(),
  }),
  z.object({
    op: z.literal('set_transition'),
    clipId: z.string().trim().min(1),
    transitionId: z.string().trim().min(1).nullable(),
    durationSec: z.number().min(0.05).max(3).optional(),
  }),
  z.object({
    op: z.literal('set_fades'),
    clipId: z.string().trim().min(1),
    fadeIn: z.number().nonnegative().max(4).optional(),
    fadeOut: z.number().nonnegative().max(4).optional(),
  }),
  z.object({
    op: z.literal('set_clip_visual'),
    clipId: z.string().trim().min(1),
    scale: z.number().min(0.1).max(4).optional(),
    opacity: z.number().min(0).max(1).optional(),
    fit: z.enum(['cover', 'contain']).optional(),
  }),
  z.object({
    op: z.literal('add_track'),
    kind: z.enum(['video', 'audio', 'effect', 'text']),
    name: z.string().trim().min(1).max(80),
    position: z.enum(['top', 'above_vocal', 'bottom']).optional(),
    muted: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('update_track'),
    trackId: z.string().trim().min(1),
    name: z.string().trim().min(1).max(80).optional(),
    muted: z.boolean().optional(),
    hidden: z.boolean().optional(),
    locked: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('set_clip_audio'),
    clipId: z.string().trim().min(1),
    volume: z.number().min(0).max(2).optional(),
    muted: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('set_clip_effects'),
    clipId: z.string().trim().min(1),
    /** Substitui a lista inteira do clipe; lista vazia remove todos. */
    effects: z.array(z.object({ id: z.string().trim().min(1), intensity: z.number().min(0.1).max(2).default(1) })).max(12),
  }),
  z.object({
    op: z.literal('set_clip_animation'),
    clipId: z.string().trim().min(1),
    inId: z.string().trim().min(1).nullable().optional(),
    outId: z.string().trim().min(1).nullable().optional(),
    comboId: z.string().trim().min(1).nullable().optional(),
    inDuration: z.number().min(0.1).max(5).optional(),
    outDuration: z.number().min(0.1).max(5).optional(),
  }),
  z.object({
    op: z.literal('insert_effect'),
    effectId: z.string().trim().min(1),
    start: z.number().nonnegative(),
    durationSec: z.number().min(0.1),
    intensity: z.number().min(0.1).max(2).default(1),
    trackId: z.string().trim().min(1).optional(),
  }),
  z.object({
    op: z.literal('duplicate_clip'),
    clipId: z.string().trim().min(1),
    start: z.number().nonnegative(),
    trackId: z.string().trim().min(1).optional(),
  }),
  z.object({ op: z.literal('remove_track'), trackId: z.string().trim().min(1) }),
  z.object({
    op: z.literal('reorder_track'),
    trackId: z.string().trim().min(1),
    /** Faixa que ficará logo abaixo; `null` leva para o fim, acima da música. */
    beforeTrackId: z.string().trim().min(1).nullable(),
  }),
  z.object({
    op: z.literal('set_watermark'),
    watermarkId: z.string().trim().min(1).optional(),
    assetId: z.string().trim().min(1).optional(),
    corner: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center']).optional(),
    scale: z.number().min(0.05).max(0.45).optional(),
    opacity: z.number().min(0.05).max(1).optional(),
    margin: z.number().min(0).max(0.12).optional(),
  }),
  z.object({ op: z.literal('remove_watermark'), watermarkId: z.string().trim().min(1) }),
  z.object({ op: z.literal('set_aspect'), aspect: z.enum(['16:9', '9:16', '1:1']) }),
  z.object({ op: z.literal('apply_cinematic_bookends'), plan: CinematicBookendPlanSchema }),
  z.object({
    op: z.literal('add_text_overlay'),
    trackId: z.string().trim().min(1).optional(),
    start: z.number().nonnegative(),
    durationSec: z.number().min(0.2).max(60),
    title: z.string().trim().min(1).max(200),
    subtitle: z.string().trim().max(240).optional(),
    templateId: z.string().trim().min(1).max(80).default('classic-minimal'),
    motionId: z.string().trim().min(1).max(80).nullable().optional(),
    xPercent: z.number().min(0).max(100).optional(),
    yPercent: z.number().min(0).max(100).optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    colorHex: z.string().trim().max(20).optional(),
    fontFamily: z.string().trim().max(120).nullable().optional(),
    fontWeight: z.union([z.number().int().min(100).max(900), z.string().trim().max(24)]).nullable().optional(),
    fontSizePercent: z.number().min(1).max(25).optional(),
    letterSpacing: z.string().trim().max(32).nullable().optional(),
    textTransform: z.enum(['none', 'uppercase', 'lowercase']).nullable().optional(),
    showPlate: z.boolean().optional(),
    fadeIn: z.number().nonnegative().max(3).optional(),
    fadeOut: z.number().nonnegative().max(3).optional(),
  }),
  z.object({
    op: z.literal('update_text_clip'),
    clipId: z.string().trim().min(1),
    title: z.string().trim().min(1).max(200).optional(),
    subtitle: z.string().trim().max(240).optional(),
    templateId: z.string().trim().min(1).max(80).optional(),
    motionId: z.string().trim().min(1).max(80).nullable().optional(),
    xPercent: z.number().min(0).max(100).optional(),
    yPercent: z.number().min(0).max(100).optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    colorHex: z.string().trim().max(20).optional(),
    fontFamily: z.string().trim().max(120).nullable().optional(),
    fontWeight: z.union([z.number().int().min(100).max(900), z.string().trim().max(24)]).nullable().optional(),
    fontSizePercent: z.number().min(1).max(25).optional(),
    letterSpacing: z.string().trim().max(32).nullable().optional(),
    textTransform: z.enum(['none', 'uppercase', 'lowercase']).nullable().optional(),
    showPlate: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('resolve_placeholder'),
    placeholderClipId: z.string().trim().min(1).optional(),
    reservationId: z.string().trim().min(1).optional(),
    assetId: z.string().trim().min(1),
    inPoint: z.number().nonnegative().default(0),
    outPoint: z.number().positive().optional(),
    fadeIn: z.number().nonnegative().max(3).optional(),
    fadeOut: z.number().nonnegative().max(3).optional(),
    colorGrade: EditorClipColorGradeSchema.nullable().optional(),
  }),
])

export type TimelinePatchAction = z.infer<typeof TimelinePatchActionSchema>

/** Limite do campo `reason` das ferramentas de timeline. */
export const TIMELINE_TOOL_REASON_MAX = 240

/**
 * Encurta a justificativa (`reason`) longa demais em vez de recusar a alteração inteira: um agente que explica
 * demais não deve perder o patch por isso ("Too big: expected string to have <=240 characters").
 */
export function clampTimelineToolReason(rawInput: unknown): unknown {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) return rawInput
  const record = rawInput as Record<string, unknown>
  const reason = record.reason
  if (typeof reason !== 'string') return rawInput
  const trimmed = reason.trim()
  if (trimmed.length <= TIMELINE_TOOL_REASON_MAX) return rawInput
  return { ...record, reason: `${trimmed.slice(0, TIMELINE_TOOL_REASON_MAX - 1).trimEnd()}…` }
}

export const TimelineApplyPatchInputSchema = ToolCallMetaSchema.extend({
  editorProjectId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(3).max(240),
  operations: z.array(TimelinePatchActionSchema).min(1),
})

export const TimelineRollbackInputSchema = ToolCallMetaSchema.extend({
  editorProjectId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  targetSnapshotId: z.string().trim().min(1).optional(),
  targetVersion: z.number().int().positive().optional(),
  reason: z.string().trim().min(3).max(240).default('Rollback autoral de revisão'),
})

export interface AtlasMcpToolDescriptor {
  name: string
  description: string
  readOnly: boolean
  paidExternal: boolean
  inputJsonSchema: Record<string, unknown>
}

const RESEARCH_REFERENCE_ITEM_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    url: { type: 'string' },
    accessedAt: { type: 'string' },
    visuallyInspected: { type: 'boolean' },
    accessMode: {
      type: 'string',
      enum: ['visual_inspected', 'metadata_or_article_verified'],
    },
    observation: { type: 'string' },
    originalAdaptation: { type: 'string' },
  },
  required: ['title', 'url', 'accessedAt', 'visuallyInspected', 'observation', 'originalAdaptation'],
} as const

const ESTIMATED_RESOURCES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    vocalScenes: { type: 'number' },
    brollScenes: { type: 'number' },
    estimatedFlowCredits: { type: 'number' },
    estimatedGpuMinutes: { type: 'number' },
  },
  required: ['vocalScenes', 'brollScenes'],
} as const

const GENERIC_METADATA_OBJECT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    checkpointStep: { type: 'string' },
    notes: { type: 'string' },
    prompt: { type: 'string' },
    haltedAtConceptApprovalGate: { type: 'boolean' },
  },
} as const

export const ATLAS_MCP_TOOL_DESCRIPTORS: AtlasMcpToolDescriptor[] = [
  {
    name: 'get_project',
    description:
      'Lê dados consolidados de um projeto musical, letra oficial, orientações criativas, faixa vinculada e status do AI Studio.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' }, ownerUserId: { type: 'string' } },
      required: ['projectId'],
    },
  },
  {
    name: 'list_artists',
    description: 'Lista artistas/canais cadastrados e indica se possuem perfil de identidade permanente.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, ownerUserId: { type: 'string' } },
    },
  },
  {
    name: 'get_artist_references',
    description: 'Obtém identidade permanente, integrantes da banda e fotos-base permitidas do artista.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: { channelId: { type: 'string' }, ownerUserId: { type: 'string' } },
      required: ['channelId'],
    },
  },
  {
    name: 'get_artist_history',
    description:
      'Consulta histórico de produções anteriores, conceitos aprovados/rejeitados e preferências confirmadas do artista para impedir repetição de conceitos, cenários ou figurinos.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        channelId: { type: 'string' },
        excludeProjectId: { type: 'string' },
        ownerUserId: { type: 'string' },
      },
      required: ['channelId'],
    },
  },
  {
    name: 'analyze_music_track',
    description:
      'Analisa deterministicamente o arquivo de áudio real (duração, sampleRate, curva RMS por janelas, silêncios, picos dinâmicos, onsets e cues vocais) separando fatos medidos de Style/letra.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        trackId: { type: 'string' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'save_research_sources',
    description:
      'Registra fontes profissionais pesquisadas na internet com URL, data de acesso, modo de inspeção (visual_inspected vs metadata_or_article_verified), observação verificada e adaptação original sanitizada.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        sources: { type: 'array', items: RESEARCH_REFERENCE_ITEM_JSON_SCHEMA },
      },
      required: ['projectId', 'requestId', 'runId', 'sources'],
    },
  },
  {
    name: 'list_memory_items',
    description:
      'Lista memórias e preferências isoladas por usuário, artista ou projeto no Atlas Personal Intelligence.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        ownerUserId: { type: 'string' },
        scope: { type: 'string', enum: ['user', 'artist', 'project'] },
        channelId: { type: 'string' },
        projectId: { type: 'string' },
        includeCandidates: { type: 'boolean' },
      },
    },
  },
  {
    name: 'record_feedback_memory',
    description:
      'Registra aprendizado ou preferência candidata/confirmada isolada por usuário, artista ou projeto no Atlas Personal Intelligence.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        ownerUserId: { type: 'string' },
        scope: { type: 'string', enum: ['user', 'artist', 'project'] },
        channelId: { type: 'string' },
        category: { type: 'string' },
        memoryKey: { type: 'string' },
        memoryValue: {
          type: 'object',
          properties: {
            rule: { type: 'string' },
            reason: { type: 'string' },
          },
        },
        sourceKind: {
          type: 'string',
          enum: ['explicit_feedback', 'approval_decision', 'rejection_decision', 'manual_edit'],
        },
        sourceRefId: { type: 'string' },
        autoConfirm: { type: 'boolean' },
      },
      required: ['projectId', 'requestId', 'scope', 'category', 'memoryKey', 'memoryValue'],
    },
  },
  {
    name: 'review_memory_item',
    description:
      'Confirma, descarta ou exclui um item de memória aprendida pelo Atlas Personal Intelligence registrando origem, versão e autorização humana.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        ownerUserId: { type: 'string' },
        memoryId: { type: 'string' },
        decision: { type: 'string', enum: ['confirmed', 'dismissed', 'deleted'] },
        version: { type: 'string' },
        origin: { type: 'string' },
        humanAuthorization: { type: 'string' },
        projectId: { type: 'string' },
        runId: { type: 'string' },
        channelId: { type: 'string' },
        updatedMemoryValue: {
          type: 'object',
          properties: {
            rule: { type: 'string' },
            notes: { type: 'string' },
          },
        },
      },
      required: ['requestId', 'memoryId', 'decision'],
    },
  },
  {
    name: 'approve_concept_for_planning',
    description:
      'Registra a aprovação humana formal de um conceito para iniciar o planejamento completo (Seções 4 e 5) mantendo allowPaidGeneration=false.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        conceptId: { type: 'string' },
        humanAuthorizationNote: { type: 'string' },
      },
      required: ['projectId', 'requestId', 'runId', 'conceptId', 'humanAuthorizationNote'],
    },
  },
  {
    name: 'save_text_artifact',
    description:
      'Grava de forma atômica e confinada arquivos .md, .txt, .srt, .json ou .svg dentro das subpastas 01_Audio..10_Controle do projeto.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        subdir: {
          type: 'string',
          enum: [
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
          ],
        },
        fileName: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['projectId', 'requestId', 'subdir', 'fileName', 'content'],
    },
  },
  {
    name: 'save_storyboard_scenes',
    description:
      'Persiste no SQLite (ai_studio_scenes) e em 03_Direcao/STORYBOARD_COMPLETO.json o storyboard integral com os 24+ atributos cinematográficos e status provisório.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        scenes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sceneId: { type: 'string' },
              sceneNumber: { type: 'number' },
              sceneKind: { type: 'string', enum: ['vocal_lipsync', 'broll'] },
              intervalClass: { type: 'string' },
              requiresLipSync: { type: 'boolean' },
              editStartSec: { type: 'number' },
              editEndSec: { type: 'number' },
              editDurationSec: { type: 'number' },
              genStartSec: { type: 'number' },
              genEndSec: { type: 'number' },
              genDurationSec: { type: 'number' },
              syncOffsetSec: { type: 'number' },
              songExcerpt: { type: 'string' },
              narrativeFunction: { type: 'string' },
              location: { type: 'string' },
              wardrobe: { type: 'string' },
              initialState: { type: 'string' },
              finalState: { type: 'string' },
              physicalAction: { type: 'string' },
              emotionalExpression: { type: 'string' },
              framing: { type: 'string' },
              lens: { type: 'string' },
              cameraPosition: { type: 'string' },
              cameraMotion: { type: 'string' },
              lightingDirection: { type: 'string' },
              continuityStrategy: { type: 'string' },
              timelinePositionDescription: { type: 'string' },
              targetEngine: { type: 'string', enum: ['comfyui_ltx_2_3', 'google_flow_veo3'] },
              flowPrompt: { type: 'string' },
              ltxPrompt: { type: 'string' },
              veoPrompt: { type: 'string' },
            },
            required: ['sceneId', 'sceneNumber', 'sceneKind', 'requiresLipSync'],
          },
        },
      },
      required: ['projectId', 'requestId', 'runId', 'scenes'],
    },
  },
  {
    name: 'prepare_editor_placeholder_timeline',
    description:
      'Cria/atualiza projeto editável no Editor nativo com áudio master intacto, placeholders identificados para cortes vocais (com syncOffsetSec) e B-rolls, legendas, abertura/encerramento, marca d’água e validação completa sem declarar edição real concluída.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        trackId: { type: 'string' },
        projectTitle: { type: 'string' },
        openingTitleText: { type: 'string' },
        closingCreditText: { type: 'string' },
        colorGradingLook: { type: 'string' },
        watermarkLabel: { type: 'string' },
        exportResolution: { type: 'number' },
      },
      required: ['projectId', 'requestId', 'runId', 'trackId', 'projectTitle'],
    },
  },
  {
    name: 'align_lyrics',
    description: 'Alinha a letra oficial do Suno aos timestamps reais da gravação e sinaliza baixa confiança.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        trackId: { type: 'string' },
        officialLyrics: { type: 'string' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'preview_cut_plan',
    description:
      'Simula plano de cortes musicais naturais (sem gravar arquivos), separando janela de edição e janela de geração com syncOffsetSec.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        trackId: { type: 'string' },
        minCutSec: { type: 'number' },
        maxCutSec: { type: 'number' },
        generationMarginSec: { type: 'number' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'create_audio_cuts',
    description:
      'Executa um plano de cortes aprovado exportando a janela de geração em 01_Audio/ e registrando syncOffsetSec no cuts-manifest.json.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        trackId: { type: 'string' },
        format: { type: 'string', enum: ['mp3', 'wav'] },
        cuts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sceneNumber: { type: 'number' },
              label: { type: 'string' },
              intervalClass: {
                type: 'string',
                enum: ['lead_vocal', 'choir', 'instrumental', 'silence_ambience', 'spoken', 'mixed'],
              },
              requiresLipSync: { type: 'boolean' },
              editStart: { type: 'number' },
              editEnd: { type: 'number' },
              editDuration: { type: 'number' },
              genStart: { type: 'number' },
              genEnd: { type: 'number' },
              genDuration: { type: 'number' },
              syncOffsetSec: { type: 'number' },
              lyricExcerpt: { type: 'string' },
              confidence: { type: 'number' },
              reason: { type: 'string' },
            },
            required: [
              'sceneNumber',
              'label',
              'intervalClass',
              'requiresLipSync',
              'editStart',
              'editEnd',
              'editDuration',
              'genStart',
              'genEnd',
              'genDuration',
              'syncOffsetSec',
            ],
          },
        },
      },
      required: ['projectId', 'requestId', 'trackId', 'cuts'],
    },
  },
  {
    name: 'check_creative_originality',
    description:
      'Audita semanticamente uma proposta ou revisão de conceito contra conceitos, cenários, figurinos, roteiros e B-rolls anteriores, cenas rejeitadas, exemplos de manuais, formação instrumental real e participação ativa do cantor.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        runId: { type: 'string' },
        channelId: { type: 'string' },
        ownerUserId: { type: 'string' },
        includeSupersededInCurrentRun: { type: 'boolean' },
        title: { type: 'string' },
        format: {
          type: 'string',
          enum: ['live_show', 'studio', 'acoustic', 'narrative', 'cinematic', 'hybrid', 'documentary'],
        },
        artisticConcept: { type: 'string' },
        summaryScript: { type: 'string' },
        locations: { type: 'array', items: { type: 'string' } },
        wardrobeLooks: { type: 'array', items: { type: 'string' } },
        bandParticipation: { type: 'string' },
        artistMovementDirection: { type: 'string' },
        brollStrategy: { type: 'string' },
        researchReferences: { type: 'array', items: RESEARCH_REFERENCE_ITEM_JSON_SCHEMA },
      },
      required: [
        'projectId',
        'title',
        'format',
        'summaryScript',
        'locations',
        'wardrobeLooks',
        'artistMovementDirection',
      ],
    },
  },
  {
    name: 'save_creative_concept',
    description: 'Grava de forma idempotente uma proposta criativa cinematográfica fundamentada na música e na pesquisa.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        slotIndex: { type: 'number' },
        title: { type: 'string' },
        artisticConcept: { type: 'string' },
        format: {
          type: 'string',
          enum: ['live_show', 'studio', 'acoustic', 'narrative', 'cinematic', 'hybrid', 'documentary'],
        },
        musicalJustification: { type: 'string' },
        summaryScript: { type: 'string' },
        locations: { type: 'array', items: { type: 'string' } },
        wardrobeLooks: { type: 'array', items: { type: 'string' } },
        bandParticipation: { type: 'string' },
        microphoneRequirement: { type: 'string' },
        bandAndMicSetup: { type: 'string' },
        cinematographyLanguage: { type: 'string' },
        artistMovementDirection: { type: 'string' },
        lipsyncStrategy: { type: 'string' },
        brollStrategy: { type: 'string' },
        editingStrategy: { type: 'string' },
        technicalComplexity: { type: 'string' },
        researchReferences: { type: 'array', items: RESEARCH_REFERENCE_ITEM_JSON_SCHEMA },
        estimatedResources: ESTIMATED_RESOURCES_JSON_SCHEMA,
      },
      required: [
        'projectId',
        'requestId',
        'runId',
        'slotIndex',
        'title',
        'format',
        'musicalJustification',
        'summaryScript',
        'locations',
        'wardrobeLooks',
        'cinematographyLanguage',
        'artistMovementDirection',
        'editingStrategy',
        'estimatedResources',
      ],
    },
  },
  {
    name: 'save_visual_bible',
    description: 'Cria nova versão imutável da Bíblia Visual da produção sem sobrescrever versões anteriores.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        geographyAndFloorPlan: { type: 'string' },
        materialsAndPalette: { type: 'array', items: { type: 'string' } },
        lightingDirection: { type: 'string' },
        plausibleOpticsAndFramings: { type: 'array', items: { type: 'string' } },
        wardrobeByRole: {
          type: 'object',
          properties: {
            cantor: { type: 'string' },
            banda: { type: 'string' },
            protagonista: { type: 'string' },
          },
        },
      },
      required: [
        'projectId',
        'requestId',
        'runId',
        'geographyAndFloorPlan',
        'materialsAndPalette',
        'lightingDirection',
        'plausibleOpticsAndFramings',
        'wardrobeByRole',
      ],
    },
  },
  {
    name: 'lock_reference',
    description: 'Trava ou destrava uma referência visual aprovada do projeto.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        referenceId: { type: 'string' },
        locked: { type: 'boolean' },
        approveInDependencyGraph: { type: 'boolean' },
        runId: { type: 'string' },
        humanApprovalNote: { type: 'string' },
      },
      required: ['projectId', 'requestId', 'referenceId'],
    },
  },
  {
    name: 'validate_scene_prompts',
    description:
      'Audita deterministicamente prompts Flow, LTX-2.3 e Veo3 contra regras de formato, tags, lipsync e diversidade.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        format: {
          type: 'string',
          enum: ['live_show', 'studio', 'acoustic', 'narrative', 'cinematic', 'hybrid', 'documentary'],
        },
        linkedTagNames: { type: 'array', items: { type: 'string' } },
        scenes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sceneNumber: { type: 'number' },
              sceneKind: { type: 'string', enum: ['vocal_lipsync', 'broll'] },
              requiresLipSync: { type: 'boolean' },
              observableAction: { type: 'string' },
              framing: { type: 'string' },
              cameraMotion: { type: 'string' },
              lyricExcerpt: { type: 'string' },
              flowPrompt: { type: 'string' },
              ltxPrompt: { type: 'string' },
              veoPrompt: { type: 'string' },
            },
            required: ['sceneNumber', 'sceneKind', 'requiresLipSync', 'observableAction', 'framing', 'cameraMotion'],
          },
        },
      },
      required: ['projectId', 'scenes'],
    },
  },
  {
    name: 'save_control_artifact',
    description: 'Grava artefato JSON estruturado restrito às subpastas permitidas do projeto.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        subdir: {
          type: 'string',
          enum: [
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
          ],
        },
        fileName: { type: 'string' },
        payload: GENERIC_METADATA_OBJECT_JSON_SCHEMA,
      },
      required: ['projectId', 'requestId', 'fileName', 'payload'],
    },
  },
  {
    name: 'get_timeline',
    description:
      'Retorna a timeline nativa do Editor, versão atual (expectedVersion), assets e snapshots. Para edição por trecho, prefira detail=compact com rangeStartSec/rangeEndSec e limit; use detail=full para parâmetros completos ou inventário de todos os ativos.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        trackId: { type: 'string' },
        detail: { type: 'string', enum: ['compact', 'full'] },
        rangeStartSec: { type: 'number' },
        rangeEndSec: { type: 'number' },
        offset: { type: 'number' },
        limit: { type: 'number' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'timeline_apply_patch',
    description:
      'Aplica patch transacional atômico e reversível na timeline nativa com revisão otimista (expectedVersion), idempotência, snapshot automático para desfazer e operações completas de edição NLE (inserir, duplicar, mover, trim, split, remover, volume, efeitos, animações, cor paramétrica, transições, fades, visual, faixas, marca d\'água, formato, textos e resolução de placeholders).',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        editorProjectId: { type: 'string' },
        expectedVersion: { type: 'number' },
        reason: { type: 'string' },
        operations: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              op: {
                type: 'string',
                enum: [
                  'place_synced_vocal_clip',
                  'place_broll_overlay',
                  'set_clip_lock',
                  'replace_clip_asset',
                  'insert_clip',
                  'move_clip',
                  'trim_clip',
                  'split_clip',
                  'delete_clip',
                  'set_color_grade',
                  'set_transition',
                  'set_fades',
                  'set_clip_visual',
                  'add_track',
                  'update_track',
                  'set_clip_audio',
                  'set_clip_effects',
                  'set_clip_animation',
                  'insert_effect',
                  'duplicate_clip',
                  'remove_track',
                  'reorder_track',
                  'set_watermark',
                  'remove_watermark',
                  'set_aspect',
                  'add_text_overlay',
                  'apply_cinematic_bookends',
                  'update_text_clip',
                  'resolve_placeholder',
                ],
              },
              assetId: { type: 'string' },
              trackId: { type: 'string' },
              clipId: { type: 'string' },
              placeholderClipId: { type: 'string' },
              reservationId: { type: 'string' },
              newAssetId: { type: 'string' },
              editStart: { type: 'number' },
              editEnd: { type: 'number' },
              syncOffsetSec: { type: 'number' },
              lockClip: { type: 'boolean' },
              locked: { type: 'boolean' },
              start: { type: 'number' },
              duration: { type: 'number' },
              durationSec: { type: 'number' },
              inPoint: { type: 'number' },
              outPoint: { type: 'number' },
              atTimeSec: { type: 'number' },
              fadeIn: { type: 'number' },
              fadeOut: { type: 'number' },
              scale: { type: 'number' },
              opacity: { type: 'number' },
              fit: { type: 'string', enum: ['cover', 'contain'] },
              transitionId: { type: 'string' },
              colorGrade: GENERIC_METADATA_OBJECT_JSON_SCHEMA,
              plan: z.toJSONSchema(CinematicBookendPlanSchema, { target: 'draft-7' }),
              title: { type: 'string' },
              subtitle: { type: 'string' },
              templateId: { type: 'string' },
              motionId: { type: 'string' },
              xPercent: { type: 'number' },
              yPercent: { type: 'number' },
              align: { type: 'string', enum: ['left', 'center', 'right'] },
              colorHex: { type: 'string' },
              fontFamily: { type: 'string' },
              fontWeight: { type: 'string' },
              fontSizePercent: { type: 'number' },
              letterSpacing: { type: 'string' },
              textTransform: { type: 'string', enum: ['none', 'uppercase', 'lowercase'] },
              showPlate: { type: 'boolean' },
              name: { type: 'string' },
              kind: { type: 'string', enum: ['video', 'audio', 'effect', 'text'] },
              muted: { type: 'boolean' },
              hidden: { type: 'boolean' },
              volume: { type: 'number', description: 'Volume do clipe, 0 a 2 (1 = 100%).' },
              position: { type: 'string', enum: ['top', 'above_vocal', 'bottom'] },
              effects: {
                type: 'array',
                description: 'set_clip_effects: lista completa de efeitos do clipe; vazia remove todos.',
                items: { type: 'object', properties: { id: { type: 'string' }, intensity: { type: 'number' } }, required: ['id'] },
              },
              effectId: { type: 'string' },
              intensity: { type: 'number', description: '0.1 a 2 (1 = padrão).' },
              inId: { type: ['string', 'null'] },
              outId: { type: ['string', 'null'] },
              comboId: { type: ['string', 'null'] },
              inDuration: { type: 'number' },
              outDuration: { type: 'number' },
              beforeTrackId: { type: ['string', 'null'] },
              watermarkId: { type: 'string' },
              corner: { type: 'string', enum: ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'] },
              margin: { type: 'number' },
              aspect: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
            },
            required: ['op'],
          },
        },
      },
      required: ['projectId', 'requestId', 'editorProjectId', 'expectedVersion', 'reason', 'operations'],
    },
  },
  {
    name: 'timeline_validate',
    description:
      'Valida se a timeline cobre o áudio master sem lacunas, sem deslocamento de boca e com todos os assets existentes.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
  },
  {
    name: 'init_visual_dependency_graph',
    description:
      'Inicializa e valida o DAG de dependências visuais (cantor, banda, arquitetura, personagens narrativos, veículos/objetos e cenas dependentes) com hashes SHA-256 dos ativos permanentes.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        channelId: { type: 'string' },
      },
      required: ['projectId', 'requestId', 'runId', 'channelId'],
    },
  },
  {
    name: 'get_visual_dependency_graph',
    description:
      'Consulta o estado completo da árvore de dependências visuais, linhagem de origens/hashes/versões, prontidão de geração e cenas sinalizadas por atualizações.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        runId: { type: 'string' },
      },
      required: ['projectId', 'runId'],
    },
  },
  {
    name: 'record_pilot_qc_acceptance',
    description:
      'Registra aceitação experimental de QC visual delegado (`pilot_qc_accepted`) para referência do projeto piloto sem alterar `visuallyApprovedByHuman` nem `lockedByHuman`.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        referenceId: { type: 'string' },
        version: { type: 'number' },
        sha256: { type: 'string' },
        criticalDefects: { type: 'number' },
        qcReportPath: { type: 'string' },
        notes: { type: 'string' },
        delegateName: { type: 'string' },
      },
      required: [
        'projectId',
        'requestId',
        'runId',
        'referenceId',
        'version',
        'sha256',
        'criticalDefects',
        'qcReportPath',
        'notes',
      ],
    },
  },
  {
    name: 'flow_generate_image',
    description:
      'Submete geração de imagem no Google Flow via FlowPilot real (ou mockMode=true para testes), validando árvore de dependências, disponibilidade/custo real do provedor, proteção contra troca silenciosa gratuito->pago e controle antiduplicação.',
    readOnly: false,
    paidExternal: true,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        referenceId: { type: 'string' },
        sceneNumber: { type: 'number' },
        estimatedCredits: { type: 'number' },
        mockMode: { type: 'boolean' },
        payload: GENERIC_METADATA_OBJECT_JSON_SCHEMA,
      },
      required: ['projectId', 'requestId', 'runId'],
    },
  },
  {
    name: 'flow_generate_broll',
    description:
      'Submete geração de B-roll Veo no Google Flow conforme o modelo e resolução escolhidos na produção, validando disponibilidade real, saldo do provedor, proteção contra troca gratuito->pago e registro de telemetria financeira.',
    readOnly: false,
    paidExternal: true,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        sceneNumber: { type: 'number' },
        estimatedCredits: { type: 'number' },
        mockMode: { type: 'boolean' },
        payload: GENERIC_METADATA_OBJECT_JSON_SCHEMA,
      },
      required: ['projectId', 'requestId', 'runId'],
    },
  },
  {
    name: 'comfy_generate_lipsync',
    description:
      'Submete geração de LipSync LTX-2.5/LTX-2.3 no ComfyUI / RunPod com proteção de Pods manuais, Network Volume, desligamento automático de Pod temporário ao concluir e registro real de tempo de GPU e custo.',
    readOnly: false,
    paidExternal: true,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        sceneNumber: { type: 'number' },
        estimatedUsd: { type: 'number' },
        mockMode: { type: 'boolean' },
        payload: GENERIC_METADATA_OBJECT_JSON_SCHEMA,
      },
      required: ['projectId', 'requestId', 'runId'],
    },
  },
  {
    name: 'runpod_start',
    description:
      'Solicita inicialização controlada de GPU RunPod temporária com proteção de Pods manuais, Network Volume e registro de telemetria financeira.',
    readOnly: false,
    paidExternal: true,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        runId: { type: 'string' },
        estimatedUsd: { type: 'number' },
        mockMode: { type: 'boolean' },
        payload: GENERIC_METADATA_OBJECT_JSON_SCHEMA,
      },
      required: ['projectId', 'requestId', 'runId'],
    },
  },
  {
    name: 'reconcile_external_job',
    description:
      'Reconcilia o estado de um job externo marcado como uncertain_needs_reconciliation após timeout de transporte antes de permitir novo disparo.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        targetRequestId: { type: 'string' },
        providerOutcome: {
          type: 'string',
          enum: ['completed_and_billed', 'never_received_by_provider'],
        },
        actualCredits: { type: 'number' },
        actualUsd: { type: 'number' },
        providerJobId: { type: 'string' },
        runId: { type: 'string' },
        recoveredArtifactSourcePath: { type: 'string' },
        recoveredRemoteMediaId: { type: 'string' },
        reconciliationNote: { type: 'string' },
      },
      required: ['projectId', 'requestId', 'targetRequestId', 'providerOutcome'],
    },
  },
  {
    name: 'get_music_intelligence_study',
    description:
      'Consulta o estudo musical completo salvo (metadados em samples, atividade vocal, subtipos, regiões ambíguas, validação determinística e elegibilidade LipSync) para a faixa do projeto.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        trackId: { type: 'string' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'validate_music_segments',
    description:
      'Executa o validador determinístico em samples (≤ 30.000 ms, cobertura integral, 0 lacunas, 0 sobreposições, roteamento LipSync seguro) sobre os segmentos do estudo musical salvo.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        trackId: { type: 'string' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'reanalyze_music_segment',
    description:
      'Reanalisa um único segmento do estudo musical preservando edições manuais dos demais segmentos e validando deterministicamente via Single-Writer.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        trackId: { type: 'string' },
        segmentId: { type: 'string' },
      },
      required: ['projectId', 'requestId', 'trackId', 'segmentId'],
    },
  },
  {
    name: 'get_production_context_manifest',
    description:
      'Retorna o manifesto integral sob demanda da produção (mandato, master WAV/duração/SHA-256, conceito criativo completo aprovado, mapa de cobertura e reservas, Bíblia Visual, storyboard, mídias geradas, revisão da timeline, pendências e ferramentas disponíveis) sem truncamento silencioso (G2).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        runId: { type: 'string' },
        editorProjectId: { type: 'string' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'get_editorial_reservations',
    description:
      'Lista de forma paginada todas as reservas editoriais (editorial_deferred / flexible_coverage) do Mapa de Cobertura P05 e editing-plan.json, indicando quais intervalos já estão cobertos ou pendentes na timeline (G2).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        runId: { type: 'string' },
        editorProjectId: { type: 'string' },
        onlyUncovered: { type: 'boolean' },
        offset: { type: 'number' },
        limit: { type: 'number' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'update_editorial_reservation_status',
    description:
      'Registra de forma persistente e honesta o estado de uma reserva editorial (ex.: blocked_needs_decision, alternative_requested, resolved, pending) sem fabricar mídia nem ocultar lacuna quando não há mídia aceitável disponível (G5 / T49).',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
        resId: { type: 'string' },
        status: {
          type: 'string',
          enum: ['pending', 'blocked_needs_decision', 'alternative_requested', 'resolved'],
        },
        reason: { type: 'string' },
        suggestedAlternative: { type: 'string' },
      },
      required: ['projectId', 'resId', 'status', 'reason'],
    },
  },
  {
    name: 'get_storyboard_and_assets',
    description:
      'Consulta paginada do storyboard completo (janelas edit/gen, syncOffsetSec, prompts), ativos realmente gerados (frames e vídeos LipSync com versões, caminhos reais e QC) e Bíblia Visual aprovada com referências utilizáveis (G2).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
        includeVisualBible: { type: 'boolean' },
        sceneNumbers: { type: 'array', items: { type: 'number' } },
        offset: { type: 'number' },
        limit: { type: 'number' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'get_full_lyrics_and_captions',
    description:
      'Retorna a letra oficial completa, Style, cortes musicais e todas as legendas sincronizadas (paginadas, sem limite de 60/120 itens) da música master (G2).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        trackId: { type: 'string' },
        offset: { type: 'number' },
        limit: { type: 'number' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'timeline_list_snapshots',
    description:
      'Lista os snapshots versionados imutáveis da timeline disponíveis para rollback/undo auditável (G3 / T44).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'timeline_rollback',
    description:
      'Restaura a timeline para um snapshot versionado anterior (por targetSnapshotId ou targetVersion) com controle otimista de revisão (expectedVersion) e preservação do histórico (G3 / T44).',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requestId: { type: 'string' },
        editorProjectId: { type: 'string' },
        expectedVersion: { type: 'number' },
        targetSnapshotId: { type: 'string' },
        targetVersion: { type: 'number' },
        reason: { type: 'string' },
      },
      required: ['projectId', 'requestId', 'editorProjectId', 'expectedVersion'],
    },
  },
  {
    name: 'extract_frames',
    description:
      'Extrai quadros reais (JPEG) em timecodes exatos de um asset autorizado do projeto ou de uma prévia renderizada, retornando caminhos gravados + blocos multimodais reais `{ type: "image" }` para visão do agente (G4 / T41).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        assetId: { type: 'string' },
        previewPath: { type: 'string' },
        timesSec: { type: 'array', items: { type: 'number' } },
        maxWidth: { type: 'number' },
      },
      required: ['projectId', 'timesSec'],
    },
  },
  {
    name: 'create_contact_sheet',
    description:
      'Gera folha de contato 3x2 com timecodes reais sobre qualquer intervalo de um asset autorizado ou prévia renderizada e retorna imagem real `{ type: "image" }` + arquivo gravado (G4 / T41).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        assetId: { type: 'string' },
        previewPath: { type: 'string' },
        rangeStartSec: { type: 'number' },
        rangeEndSec: { type: 'number' },
        frameCount: { type: 'number' },
        storyboardFrames: {
          type: 'boolean',
          description: 'true = folha com as imagens das cenas criadas no Clipe com IA (até 9 por vez), com o refId de cada posição.',
        },
        productionReferences: {
          type: 'boolean',
          description: 'true = folha com as imagens de referência da Bíblia Visual (cenário, palco, looks, fichas) da produção vinculada (até 9 por vez).',
        },
        offset: { type: 'number', description: 'Primeira imagem da folha quando storyboardFrames ou productionReferences é true.' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'audit_timeline_originality',
    description: 'Compara a revisão atual com TODAS as outras montagens do Atlas, de qualquer artista: abertura, encerramento, transições, efeitos, animações, modelos de título, fontes, cor e ritmo. Devolve o que ficou parecido e com qual vídeo, para reformular.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['editorProjectId'],
      properties: { editorProjectId: { type: 'string' } },
    },
  },
  {
    name: 'render_timeline_proxy',
    description:
      'Renderiza prévia real (MP4 com vídeo + áudio master + cor + fades + transições + textos) de QUALQUER intervalo [rangeStartSec, rangeEndSec] da revisão atual da timeline, gerando também folha de contato real e métricas técnicas. Se for chamar inspect_render em seguida, use includeContactSheet=false para evitar envio duplicado de imagens.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        rangeStartSec: { type: 'number' },
        rangeEndSec: { type: 'number' },
        includeAudio: { type: 'boolean' },
        resolution: { type: 'number', enum: [720, 1080] },
        contactSheetFrames: { type: 'number' },
        includeContactSheet: { type: 'boolean' },
      },
      required: ['projectId', 'rangeStartSec', 'rangeEndSec'],
    },
  },
  {
    name: 'inspect_render',
    description:
      'Inspeciona uma prévia renderizada do projeto extraindo quadros reais em timecodes pedidos + telemetria técnica honesta (decodificação, resolução, fps, áudio dB, black-frames/congelamento) sem fabricar aprovação artística (G4 / T42).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        previewPath: { type: 'string' },
        timesSec: { type: 'array', items: { type: 'number' } },
        frameCount: { type: 'number' },
        rangeStartSec: { type: 'number' },
        rangeEndSec: { type: 'number' },
      },
      required: ['projectId', 'previewPath'],
    },
  },
]
