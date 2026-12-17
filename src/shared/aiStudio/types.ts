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

/**
 * Quem gera as imagens/vídeos no Google Flow.
 * - `automatic`: o Atlas conduz o FlowPilot sozinho (lotes de referências, frames e B-roll).
 * - `manual_flow`: o Atlas entrega o kit de prompts e o usuário gera no Flow à mão; nada é submetido ao Flow
 *   automaticamente e os arquivos voltam por importação manual.
 */
export type AiStudioGenerationMode = 'automatic' | 'manual_flow'

/**
 * Controla a disponibilidade do modo automático (`automatic`) no Clipe com IA junto com o modo manual
 * (`manual_flow`, aba "Criar no Flow" + pasta `00_Flow`). Ambos os modos coexistem por produção
 * (e separadamente para referências e cenas). Pode ser desligado como kill-switch via
 * `setAutomaticFlowGenerationEnabled(false)` em testes ou contingência operacional.
 */
let automaticFlowGenerationEnabled = true

export function isAutomaticFlowGenerationEnabled(): boolean {
  return automaticFlowGenerationEnabled
}

/** Ativa ou desativa o modo automático globalmente (kill-switch de segurança e testes). */
export function setAutomaticFlowGenerationEnabled(enabled: boolean): void {
  automaticFlowGenerationEnabled = enabled
}

export function normalizeAiStudioGenerationMode(raw: unknown): AiStudioGenerationMode {
  if (!automaticFlowGenerationEnabled) return 'manual_flow'
  return raw === 'manual_flow' ? 'manual_flow' : 'automatic'
}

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
  | 'spoken'
  | 'choir'
  | 'vocalization'
  | 'instrumental'
  | 'breath'
  | 'pause'
  | 'silence_ambience'
  | 'transition'
  | 'mixed'
  | 'uncertain'

export type AiStudioSceneKind = 'vocal_lipsync' | 'broll'

export type ResearchAccessMode = 'visual_inspected' | 'metadata_or_article_verified'

export type ArtistFormationType = 'solo' | 'duo' | 'band' | 'ensemble' | 'variable'

export type ArtistReferenceOrigin = 'user_official' | 'ai_generated'

export type ArtistReferenceRole =
  | 'primary_official'
  | 'character_sheet'
  | 'band_sheet'
  | 'facial'
  | 'body'
  | 'tattoo'
  | 'band_group'
  | 'musician_primary'
  | 'musician_character_sheet'
  | 'musician_additional'
  | 'instrument'
  | 'microphone'

export interface NormalizedSheetCropBox {
  /** Coordenadas normalizadas (0..1) relativas às dimensões originais da prancha. */
  x: number
  y: number
  width: number
  height: number
}

export type CharacterSheetSemanticCategory =
  | 'face_front'
  | 'face_three_quarter_left'
  | 'face_three_quarter_right'
  | 'face_profile_left'
  | 'face_profile_right'
  | 'face_closeup'
  | 'face_expression'
  | 'detail_eyes'
  | 'detail_beard'
  | 'detail_skin'
  | 'detail_hair'
  | 'tattoo_neck'
  | 'tattoo_right_arm'
  | 'tattoo_left_arm'
  | 'tattoo_other'
  | 'body_front'
  | 'body_side'
  | 'body_back'
  | 'body_full'
  | 'band_ensemble'
  | 'musician_face'
  | 'musician_body_instrument'
  | 'unclassified'

export interface ExtractedSheetCropItem {
  id: string
  kind:
    | 'singer_pose'
    | 'singer_face_closeup'
    | 'band_ensemble_clean'
    | 'musician_face_portrait'
    | 'musician_body_instrument'
  /** Categoria semântica fina da região extraída (rosto frontal, 3/4, perfil, olhos, barba, cabelo, tatuagens, corpo etc.). */
  semanticCategory?: CharacterSheetSemanticCategory
  /** Título da seção de origem detectada na prancha (ex.: ROSTO - VISTAS, DETALHES, TATUAGENS - BRAÇOS). */
  sectionLabel?: string | null
  label: string
  sourceSheetRole: 'character_sheet' | 'band_sheet'
  sourceSheetPath: string
  sourceSheetSha256: string
  cropPath: string
  cropBox: NormalizedSheetCropBox
  pixelBox: { x: number; y: number; width: number; height: number }
  /** Origem do recorte: semântico local, visão multimodal IA ou seleção manual do usuário. */
  origin?: 'auto_semantic' | 'auto_vision_ai' | 'manual_user_crop'
  /** Confiança semântica estimada (0..1). */
  confidence?: number
  /** Resultado da validação pré-geração (recortes rejeitados nunca vão para o Google Flow). */
  validationStatus?: 'validated' | 'warning' | 'rejected'
  validationNotes?: string[]
  ocrHeaderText?: string | null
  ocrCaptionText?: string | null
  memberId?: string | null
  detectedName?: string | null
  detectedRole?: string | null
  detectedInstrument?: string | null
  extractedAt: string
}

export interface ArtistSheetInterpretationReport {
  sheetRole: 'character_sheet' | 'band_sheet'
  sourcePath: string
  sourceSha256: string
  sourceWidth: number
  sourceHeight: number
  layoutKind:
    | 'editorial_grid'
    | 'horizontal_poses'
    | 'split_ensemble_and_portraits'
    | 'horizontal_musicians_row'
    | 'grid_cards'
    | 'single_subject'
  analysisMethod?: 'layout_ocr_semantic' | 'hybrid_vision_ai' | 'manual_only'
  detectedSubjectsCount: number
  ocrUsed: boolean
  visionAiUsed?: boolean
  crops: ExtractedSheetCropItem[]
  rejectedCropsCount?: number
  rejectedCrops?: ExtractedSheetCropItem[]
  warnings: string[]
  analyzedAt: string
}

export interface ArtistReferenceAssetRecord {
  id: string
  role: ArtistReferenceRole
  label: string
  localPath: string
  sha256?: string | null
  width?: number | null
  height?: number | null
  fileSize?: number | null
  origin: ArtistReferenceOrigin
  /** Quanto menor o número, maior a prioridade. Referências oficiais do usuário sempre precedem imagens de IA. */
  priorityRank: number
  /** CharacterSheets permanentes têm trava obrigatória contra substituição automática. */
  lockedFromAutoReplace: boolean
  memberId?: string | null
  equipmentId?: string | null
  notes?: string
  addedAt: string
  replacedAt?: string | null
}

export interface ArtistTattooSpec {
  id: string
  description: string
  anatomicalLocation: string
  anatomicalSide: 'left' | 'right' | 'center' | 'bilateral'
  visibilityNotes?: string
  /** Invariante de continuidade: nunca espelhar horizontalmente quando houver tatuagens cadastradas. */
  neverMirror: boolean
  referenceImagePath?: string | null
}

export interface ArtistMusicalIdentity {
  genres: string[]
  vocalProfile: string
  artisticPersona: string
  visualSignature: string
  avoidVisualElements: string[]
}

export interface ArtistWardrobePreferences {
  preferredStyles: string[]
  preferredFabricsAndPalette: string[]
  avoidStyles: string[]
  notes: string
}

export interface ArtistEquipmentReference {
  id: string
  kind: 'instrument' | 'microphone'
  name: string
  category: string
  description: string
  ownerRole?: string
  referenceImagePath?: string | null
  isPrimary?: boolean
  notes?: string
}

export interface ArtistProductionEvaluation {
  id: string
  projectId?: string | null
  runId?: string | null
  productionTitle: string
  wardrobeSummary: string
  scenarioSummary?: string
  rating?: number | null
  notes: string
  createdAt: string
}

export interface ArtistBandMember {
  id: string
  name: string
  /** Função musical (ex.: Guitarrista, Baterista, Violonista, Baixista, Dupla vocal). */
  musicalRole?: string
  /** Mantido sincronizado com `officialInstrument` para compatibilidade legada. */
  instrument: string
  officialInstrument?: string
  instrumentReferenceImagePath?: string | null
  primaryImagePath?: string | null
  characterSheetPath?: string | null
  characterSheetLocked?: boolean
  /** Recorte facial limpo (sem barras de texto) extraído automaticamente da BandSheet. */
  extractedFaceCropPath?: string | null
  /** Recorte de corpo + instrumento extraído automaticamente da BandSheet. */
  extractedBodyInstrumentCropPath?: string | null
  /** Índice posicional (da esquerda para a direita) na BandSheet original. */
  sheetSlotIndex?: number | null
  physicalCharacteristics?: string
  tattoos?: ArtistTattooSpec[]
  wardrobePreferences?: string
  /** Mantido sincronizado com imagem principal, CharacterSheet e referências adicionais para compatibilidade legada. */
  basePhotoPaths: string[]
  additionalReferencePaths?: string[]
  activeInDefaultLineup?: boolean
  notes?: string
}

export interface ArtistIdentityProfile {
  artisticMetadata?: import('../creativeEngine/cinematicBookends').ArtisticMetadata
  id: string
  ownerUserId: string
  channelId: string
  stageName: string
  formationType?: ArtistFormationType
  /** Imagem principal oficial do artista (opcional quando já há CharacterSheet consolidado; prioridade absoluta sobre IA). */
  primaryOfficialImagePath?: string | null
  /** Prancha consolidada oficial do cantor (nome sugerido: CharacterSheet.png; função definida pelo cadastro, nunca auto-substituída). */
  permanentCharacterSheetPath?: string | null
  permanentCharacterSheetLocked?: boolean
  permanentCharacterSheetHistory?: ArtistReferenceAssetRecord[]
  /** Prancha consolidada oficial da banda (nome sugerido: BandSheet.png; função definida pelo cadastro, nunca auto-substituída). */
  permanentBandSheetPath?: string | null
  permanentBandSheetLocked?: boolean
  permanentBandSheetHistory?: ArtistReferenceAssetRecord[]
  /** Resultado da interpretação automática da prancha do cantor (recortes limpos sem alterar o original). */
  characterSheetAnalysis?: ArtistSheetInterpretationReport | null
  /** Resultado da interpretação automática da prancha da banda (recortes individuais + visão de conjunto limpa + OCR). */
  bandSheetAnalysis?: ArtistSheetInterpretationReport | null
  /** Figurinos presentes nas pranchas oficiais NÃO são permanentes — o figurinista cria looks novos por produção. */
  referenceWardrobeIsPermanent?: false
  facialReferencePaths?: string[]
  bodyReferencePaths?: string[]
  bandGroupReferencePaths?: string[]
  facialIdentityNotes: string
  bodyAndAgeNotes: string
  /** Características físicas imutáveis consolidadas. */
  immutablePhysicalTraits?: string
  distinctiveMarks: string
  tattoos?: ArtistTattooSpec[]
  musicalIdentity?: ArtistMusicalIdentity
  wardrobePreferences?: ArtistWardrobePreferences
  referenceInstruments?: ArtistEquipmentReference[]
  referenceMicrophones?: ArtistEquipmentReference[]
  officialReferenceAssets?: ArtistReferenceAssetRecord[]
  productionEvaluations?: ArtistProductionEvaluation[]
  basePhotoPaths: string[]
  bandMembers: ArtistBandMember[]
  durablePreferences: string[]
  createdAt: string
  updatedAt: string
}

export type FlowReferenceIngredientType =
  | 'singer_character_sheet'
  | 'singer_primary_official'
  | 'singer_face_reinforcement'
  | 'musician_character_sheet'
  | 'musician_body_instrument_crop'
  | 'musician_face_reinforcement'
  | 'band_sheet_consolidated'
  | 'official_instrument'
  | 'official_microphone'
  | 'singer_production_look'
  | 'singer_production_sheet'
  | 'musician_production_look'
  | 'band_ensemble_production'
  | 'stage_wide_master'
  | 'scenario_primary'
  | 'scenario_perspective'
  | 'production_microphone_or_prop'
  | 'edit_base_version'
  | 'other_derived'

export interface SentFlowReferenceAuditEntry {
  refId: string
  /** Alias explícito vinculado no prompt do Google Flow (ex.: [cantor], [cantor_character_sheet], [microfone]). */
  alias?: string
  label: string
  /** Nome exato do arquivo de referência utilizado/enviado. */
  fileName?: string
  /** Tipo semântico na hierarquia de referências (CharacterSheet, BandSheet, look da produção, reforço facial, etc.). */
  ingredientType?: FlowReferenceIngredientType
  sourceRole: string
  origin: ArtistReferenceOrigin | 'project_derived'
  /** Prioridade aplicada pelo seletor hierárquico (1 = mais alta). */
  hierarchyPriority?: number
  /** Indica se este ingrediente representa identidade oficial obrigatória (nunca descartável silenciosamente). */
  mandatoryOfficialIdentity?: boolean
  /** Justificativa auditável da seleção deste ingrediente. */
  selectionReason?: string
  belongsToChannelId: string | null
  originalPath: string
  originalSha256: string
  dispatchedPath: string
  dispatchedSha256: string
  usedCdpDerivative: boolean
}

export interface AiStudioDeferredFlowReferenceEntry {
  refId: string
  label: string
  fileName: string
  ingredientType: FlowReferenceIngredientType
  origin: ArtistReferenceOrigin | 'project_derived'
  originalPath: string
  deferReason: string
  mandatoryOfficialIdentity: boolean
}

export interface AiStudioGenerationReferenceAuditRecord {
  id: string
  ownerUserId: string
  projectId: string
  runId: string
  channelId: string | null
  artistProfileId: string | null
  requestId: string
  targetKind: 'reference_image' | 'scene_frame'
  targetRefOrSceneId: string
  provider: string
  referencesSent: SentFlowReferenceAuditEntry[]
  crossArtistCheckPassed: boolean
  officialPriorityEnforced: boolean
  missingMandatoryWarnings: string[]
  createdAt: string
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

export interface CreativeConceptAudiencePlan {
  sizeAndProfile: string
  positioning: string
  stageAudienceRelation: string
  audienceLighting: string
  naturalReactions: string
  peakMoments: string
  cameraPerspectives: string
  spatialContinuity: string
  audioIntegrityNote: string
}

export interface CreativeConceptActStructure {
  intro: string
  development: string
  climax: string
  outro: string
}

export interface CreativeConceptCoverageIntentForP05 {
  singerSinging: string
  singerSpeaking: string
  bandFocus: string
  audiencePresence: string
  narrativeAndBroll: string
  emotionalContinuity: string
}

export interface CreativeConceptAuthorialDossier {
  centralThesis: string
  cinematographicIdentity: string
  venueAndArchitecture: string
  scenography: string
  lightingDirection: string
  audiencePlan: CreativeConceptAudiencePlan
  singerPerformanceArc: string
  bandLineupReconciliation: string
  narrativePossibilities: string
  actStructure: CreativeConceptActStructure
  coverageIntentForP05: CreativeConceptCoverageIntentForP05
  technicalChallenges: string
  productionViability: string
  cinematicEditingPotential: string
  preliminaryEstimateNote: string
}

export interface CreativeConceptAuthorialProvenance {
  provider: string
  requestedModel: string | null
  canonicalModel: string | null
  effort: string | null
  executedAt: string
  durationMs: number
  promptSha256: string
  rawResponseSha256: string
  cacheKey: string
  cacheHit: boolean
  rawAudioSent: false
  imagesSent: false
  webResearchExecuted: boolean
  atlasPostProcessingChanges: string[]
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
  creativeDossier?: CreativeConceptAuthorialDossier
  authorialProvenance?: CreativeConceptAuthorialProvenance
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
  /** Resumo detalhado do conceito visual / direção de arte da produção. */
  visualConceptSummary?: string
  geographyAndFloorPlan: string
  materialsAndPalette: string[]
  lightingDirection: string
  plausibleOpticsAndFramings: string[]
  wardrobeByRole: Record<string, string>
  /** Especificação do microfone personalizado e regras de posicionamento sem obstrução labial. */
  microphoneSpec?: string
  /** Auditoria de instrumentos da faixa vs músicos oficialmente cadastrados na BandSheet. */
  instrumentsAndLineupNote?: string
  stagePositionsRule: string
  cameraRules: string[]
  /** Regras obrigatórias de continuidade visual desta produção. */
  continuityRules?: string[]
  /** Estimativa de créditos Google Flow para gerar todas as referências planejadas (0 gasto até autorização). */
  estimatedReferenceCreditsTotal?: number | null
  plannedReferencesCount?: number
  /** Dossiê estruturado completo P06 (visão real, identidade, banda, figurinos, teatro, palco, câmeras, plateia, grafo 5 níveis e proveniência). */
  p06Dossier?: import('./visualBible').VisualBibleP06Dossier | null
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

export type AiStudioDestinationFolderSource =
  | 'audio_folder'
  | 'custom'
  | 'existing_project'
  | 'atlas_default'

/** Preferência de finalização do videoclipe (independente do nível de automação). */
export type AiStudioFinalizationMode = 'auto_export' | 'review_before_export'

/**
 * Autorização de orçamento contínuo por produção (uma única aprovação habilita a execução
 * contínua dentro do limite aprovado, sem pedir confirmação a cada cena e sem ultrapassar o teto).
 */
export interface AiStudioPaidBudgetAuthorization {
  authorized: boolean
  authorizedAtIso: string
  approvedMaxRunpodUsd: number | null
  approvedMaxFlowCredits: number | null
  estimatedRunpodUsd: number | null
  estimatedFlowCredits: number | null
  gpuLabel?: string | null
  allowContinuousExecution: true
  note?: string | null
}

export interface AiStudioProductionConfig {
  /** `null` enquanto o mapa musical aguarda a confirmação antes da direção criativa. */
  musicStructureReview?: import('../musicAnalysis').MusicStructureReview | null
  presentationStyle?: string
  editorialFormat?: string
  /** Modelo independente para geração de referências visuais no Google Flow (persistido por produção). */
  referenceImageModel?: string | null
  /** Modelo independente para geração dos frames iniciais das cenas no Google Flow (persistido por produção). */
  sceneImageModel?: string | null
  /** Resolução preferida de imagem no Google Flow (quando suportada pelo modelo escolhido). */
  flowImageResolution?: string | null
  /** Resolução preferida de vídeo no Google Flow (quando suportada pelo modelo escolhido). */
  flowVideoResolution?: string | null
  flowModality?: 'auto' | 'free_only' | 'allow_paid'
  flowDownloadQuality?: 'original' | '1080p' | '4k'
  useNetworkVolume?: boolean
  autoTemporaryPod?: boolean
  preferredGpuId?: string | null
  networkVolumeId?: string | null
  experimentalIncludeLyricsInLtxVocal?: boolean
  destinationFolderSource?: AiStudioDestinationFolderSource
  /** Define se o videoclipe é exportado automaticamente ou disponibilizado para revisão no Editor. */
  finalizationMode?: AiStudioFinalizationMode
  /** IA principal responsável pela direção criativa, planejamento e interpretação desta produção. */
  primaryAiDirector?: import('./productionDirectorConfig').AiStudioPrimaryDirectorConfig | null
  /** Preferência de duração dos cortes LipSync (Inteligente — IA decide vs Personalizada validada contra LTX). */
  lipsyncCutDuration?: import('./productionDirectorConfig').AiStudioLipsyncCutDurationConfig | null
  /** Estratégia de criação/seleção dos B-rolls cinematográficos nesta produção. */
  brollResolutionStrategy?: import('./productionDirectorConfig').AiStudioBrollResolutionStrategy
  /** Diretor de edição/pós-produção escolhido para esta produção (herda da IA principal salvo override explícito ou modo manual). */
  editingDirectorProvider?: import('../agents/claude').EditingDirectorProvider
  /** Nível de autonomia criativa do diretor de edição (Manual, Assistido, Direção Autônoma, Diretor Criativo Completo). */
  editingDirectorAutonomyMode?: import('../agents/claude').EditingDirectorAutonomyMode
  /** Autorização contínua de orçamento pago aprovada pelo usuário para esta produção (RunPod GPU). */
  paidBudgetAuthorization?: AiStudioPaidBudgetAuthorization | null
  /** Permissões de liberdade criativa persistidas por produção (pesquisa, bancos de mídia, acervo, Flow, ComfyUI, Code Lab). */
  creativeFreedom?: import('../creativeEngine/sessionContracts').ProductionCreativeFreedomPermissions | null
  /** Mapa Inteligente de Cobertura Cinematográfica (P05) persistido de forma versionada e editável. */
  coverageMap?: import('./coverageMap').CoverageMapRecord | null
  /** Quem gera frames e B-rolls no Flow (espelhado em `AiStudioRun.sceneGenerationMode`). */
  sceneGenerationMode?: AiStudioGenerationMode
  /** Quem gera as referências visuais no Flow (espelhado em `AiStudioRun.referenceGenerationMode`). */
  referenceGenerationMode?: AiStudioGenerationMode
}

/** Resolve o modelo configurado de referências visuais desta produção (com compatibilidade retroativa para `run.imageModel`). */
export function resolveRunReferenceImageModel(
  run: Pick<AiStudioRun, 'imageModel' | 'productionConfig'> | null | undefined,
  fallback = '',
): string {
  return (
    run?.productionConfig?.referenceImageModel?.trim() ||
    run?.imageModel?.trim() ||
    fallback
  )
}

/** Resolve o modelo configurado de imagens das cenas desta produção (com compatibilidade retroativa para `run.imageModel`). */
export function resolveRunSceneImageModel(
  run: Pick<AiStudioRun, 'imageModel' | 'productionConfig'> | null | undefined,
  fallback = '',
): string {
  return (
    run?.productionConfig?.sceneImageModel?.trim() ||
    run?.imageModel?.trim() ||
    run?.productionConfig?.referenceImageModel?.trim() ||
    fallback
  )
}

/** Resolve o modelo configurado de vídeos B-roll desta produção. */
export function resolveRunBrollModel(
  run: Pick<AiStudioRun, 'brollModel'> | null | undefined,
  fallback = '',
): string {
  return run?.brollModel?.trim() || fallback
}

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
  /** Percentual desejado de cenas ComfyUI (LipSync + Banda), 0..100, por quantidade de cenas. */
  requestedComfyScenePercent?: number | null
  /** Percentual desejado de cenas B-roll (Google Flow/Veo), 0..100 (sempre 100 - comfy). */
  requestedBrollScenePercent?: number | null
  /** Configurações estruturadas escolhidas na tela Nova produção (sem alterar produções antigas). */
  productionConfig?: AiStudioProductionConfig | null
  status: AiStudioRunStatus
  productionState?: AiStudioProductionState
  lipsyncWorkflowPreset?: string
  imageModel?: string
  brollModel?: string
  officialLyrics?: string
  language?: string
  pilotMode?: boolean
  /** Frames de cena e vídeos de B-roll: gerados pelo Atlas ou manualmente no Flow pelo usuário. */
  sceneGenerationMode?: AiStudioGenerationMode
  /** Referências visuais (cantor, cenários, figurino): geradas pelo Atlas ou manualmente no Flow. */
  referenceGenerationMode?: AiStudioGenerationMode
  editorProjectId?: string | null
  approvedConceptId: string | null
  activeVisualBibleVersion: number | null
  knowledgeBundleHash: string | null
  workspaceFolderPath: string | null
  lastCheckpointStep: string | null
  agentConversationId: string | null
  errorMessage: string | null
  /** Fase persistente do pipeline automático do storyboard ("Images First, Videos Second"). */
  storyboardPhase?: import('./storyboardPhaseMachine').ProductionStoryboardPhase | null
  /** Snapshot persistido da máquina de estados e barreira de imagens desta produção. */
  storyboardPhaseState?: import('./storyboardPhaseMachine').ProductionStoryboardPhaseState | null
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
