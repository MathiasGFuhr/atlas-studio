import { z } from 'zod'
import { ATLAS_AI_PROVIDER_IDS, type AtlasAiProviderId } from '../ai/providers'

/**
 * Contratos estruturados do Diretor Cinematográfico do Atlas Neural.
 *
 * Princípios canônicos:
 * - Separa explicitamente o que foi OBSERVADO na imagem de referência das INFERÊNCIAS/SUGESTÕES.
 * - Armazena técnica cinematográfica reutilizável — nunca substitui rosto, roupa, banda, instrumentos,
 *   microfone ou cenário oficial do projeto atual (Neural Continuity).
 * - Todas as métricas são contagens reais; nunca estima economia fictícia de tokens.
 */

export const NEURAL_FRAMING_TYPES = [
  'extreme_close_up',
  'close_up',
  'medium_close_up',
  'medium_shot',
  'medium_wide',
  'wide_shot',
  'extreme_wide',
  'over_the_shoulder',
  'rear_diagonal',
  'detail_insert',
  'silhouette',
] as const
export type NeuralFramingType = (typeof NEURAL_FRAMING_TYPES)[number]

export const NEURAL_FRAMING_LABELS_PT: Record<NeuralFramingType, string> = {
  extreme_close_up: 'Close extremo / macro',
  close_up: 'Primeiro plano (close)',
  medium_close_up: 'Plano médio curto',
  medium_shot: 'Plano médio',
  medium_wide: 'Plano médio aberto',
  wide_shot: 'Plano aberto / geral',
  extreme_wide: 'Plano geral amplo (arena/palco)',
  over_the_shoulder: 'Over-the-shoulder (por cima do ombro)',
  rear_diagonal: 'Plano médio traseiro em diagonal',
  detail_insert: 'Plano detalhe (mãos/instrumento/microfone)',
  silhouette: 'Silhueta / contraluz',
}

export const NEURAL_CAMERA_HEIGHTS = ['low', 'eye_level', 'high', 'overhead'] as const
export type NeuralCameraHeight = (typeof NEURAL_CAMERA_HEIGHTS)[number]

export const NEURAL_CAMERA_ANGLES = [
  'straight',
  'low_angle',
  'high_angle',
  'dutch',
  'profile',
  'three_quarter',
  'rear_three_quarter',
] as const
export type NeuralCameraAngle = (typeof NEURAL_CAMERA_ANGLES)[number]

export const NEURAL_DEPTH_OF_FIELD = ['shallow_bokeh', 'medium', 'deep_focus'] as const
export type NeuralDepthOfField = (typeof NEURAL_DEPTH_OF_FIELD)[number]

export const NEURAL_ENERGY_LEVELS = ['low', 'medium', 'high', 'explosive'] as const
export type NeuralEnergyLevel = (typeof NEURAL_ENERGY_LEVELS)[number]

export const NEURAL_ENERGY_LABELS_PT: Record<NeuralEnergyLevel, string> = {
  low: 'Baixa / intimista',
  medium: 'Média',
  high: 'Alta',
  explosive: 'Clímax / explosiva',
}

export const NEURAL_MUSICAL_TRIGGERS = [
  'intro',
  'verse',
  'pre_chorus',
  'chorus',
  'bridge',
  'solo',
  'riff',
  'drum_fill',
  'pause',
  'buildup',
  'climax',
  'outro',
  'instrumental',
] as const
export type NeuralMusicalTrigger = (typeof NEURAL_MUSICAL_TRIGGERS)[number]

export const NEURAL_MUSICAL_TRIGGER_LABELS_PT: Record<NeuralMusicalTrigger, string> = {
  intro: 'Introdução',
  verse: 'Verso',
  pre_chorus: 'Pré-refrão',
  chorus: 'Refrão',
  bridge: 'Ponte',
  solo: 'Solo instrumental',
  riff: 'Riff',
  drum_fill: 'Virada de bateria',
  pause: 'Pausa / respiro',
  buildup: 'Crescimento instrumental',
  climax: 'Clímax emocional',
  outro: 'Encerramento',
  instrumental: 'Trecho instrumental',
}

export const NEURAL_APPLICATION_LAYERS = [
  'layerA_lipsync',
  'layerB_flow_broll',
  'layerB_comfy_instrumental',
] as const
export type NeuralApplicationLayer = (typeof NEURAL_APPLICATION_LAYERS)[number]

export const NEURAL_RECOMMENDED_ENGINES = [
  'lipsync_layer_a',
  'atlas_flow',
  'comfy_audio2',
] as const
export type NeuralRecommendedEngine = (typeof NEURAL_RECOMMENDED_ENGINES)[number]

export const NEURAL_KNOWLEDGE_TIERS = [
  'general_cinematography',
  'user_preference',
  'artist_identity',
  'project_rule',
  'one_off_correction',
] as const
export type NeuralKnowledgeTier = (typeof NEURAL_KNOWLEDGE_TIERS)[number]

export const DEFAULT_CONTINUITY_CONSTRAINTS = [
  'Preservar o rosto, idade, cabelo e identidade real do artista oficial do projeto.',
  'Manter o figurino, microfone e instrumento travados do projeto atual.',
  'Preservar os integrantes oficiais da banda, cenário e paleta de iluminação do Palco com Todos.',
  'Respeitar geometria real da plateia: zero plateia de costas para o palco.',
] as const

export const NeuralVisualObservationSchema = z.object({
  framing: z.enum(NEURAL_FRAMING_TYPES),
  framingLabel: z.string().trim().min(1).max(120),
  cameraPosition: z.string().trim().min(1).max(180),
  cameraHeight: z.enum(NEURAL_CAMERA_HEIGHTS),
  cameraAngle: z.enum(NEURAL_CAMERA_ANGLES),
  composition: z.string().trim().min(1).max(320),
  depthOfField: z.enum(NEURAL_DEPTH_OF_FIELD),
  subjectsAndActions: z.string().trim().min(1).max(320),
  artistAudienceInteraction: z.string().trim().min(1).max(240),
  lightingAndAtmosphere: z.string().trim().min(1).max(280),
  observedEnergy: z.enum(NEURAL_ENERGY_LEVELS),
  emotionalTone: z.array(z.string().trim().min(1).max(48)).min(1).max(8),
  instrumentsVisible: z.array(z.string().trim().min(1).max(48)).max(8),
})
export type NeuralVisualObservation = z.infer<typeof NeuralVisualObservationSchema>

export const NeuralCinematographyInferenceSchema = z.object({
  musicalTriggers: z.array(z.enum(NEURAL_MUSICAL_TRIGGERS)).min(1).max(8),
  energyRange: z.array(z.enum(NEURAL_ENERGY_LEVELS)).min(1).max(4),
  suggestedCameraMotion: z.string().trim().min(1).max(180),
  suggestedDurationSec: z.object({
    min: z.number().min(1).max(15),
    max: z.number().min(1).max(25),
    musicAdaptive: z.boolean().default(true),
  }),
  applicationLayer: z.enum(NEURAL_APPLICATION_LAYERS),
  recommendedEngine: z.enum(NEURAL_RECOMMENDED_ENGINES),
  musicalGenres: z.array(z.string().trim().min(1).max(48)).max(8).default(['all']),
  continuityConstraints: z.array(z.string().trim().min(1).max(260)).min(1).max(8),
})
export type NeuralCinematographyInference = z.infer<typeof NeuralCinematographyInferenceSchema>

export const NeuralCinematographyProvenanceSchema = z.object({
  imageSha256: z.string().regex(/^[a-f0-9]{64}$/),
  perceptualHash: z.string().regex(/^[a-f0-9]{16}$/),
  sourceFileName: z.string().trim().min(1).max(180),
  analyzedAt: z.string().min(10).max(40),
  provider: z.enum([...ATLAS_AI_PROVIDER_IDS, 'local_cache'] as [AtlasAiProviderId | 'local_cache', ...(AtlasAiProviderId | 'local_cache')[]]),
  modelReportedTokens: z.number().int().min(0).nullable(),
  reusedFromCache: z.boolean(),
  similarityHamming: z.number().int().min(0).max(64).optional(),
})
export type NeuralCinematographyProvenance = z.infer<typeof NeuralCinematographyProvenanceSchema>

export const NeuralCinematographyKnowledgeSchema = z.object({
  schemaVersion: z.literal(1),
  techniqueSummary: z.string().trim().min(4).max(400),
  observed: NeuralVisualObservationSchema,
  inferred: NeuralCinematographyInferenceSchema,
  provenance: NeuralCinematographyProvenanceSchema.optional(),
})
export type NeuralCinematographyKnowledge = z.infer<typeof NeuralCinematographyKnowledgeSchema>

export interface NeuralVisualStudyProposal {
  id: string
  title: string
  category: string
  text: string
  knowledge: NeuralCinematographyKnowledge
  reusedFromCache: boolean
  cacheMatchKind?: 'exact_sha256' | 'perceptual_similar' | 'none'
  similarityHamming?: number
  sourceFileName: string
}

export interface NeuralVisualStudyInput {
  expectedAccountId: string
  scope: 'user' | 'artist' | 'project'
  targetId: string | null
  provider?: AtlasAiProviderId
  imagePaths: string[]
  directorNote?: string
  /** Quando true, ignora match perceptual aproximado (ainda reaproveita SHA-256 idêntico se não forçado). */
  forceReanalyzeSimilar?: boolean
}

export interface NeuralVisualStudyResult {
  summary: string
  proposals: NeuralVisualStudyProposal[]
  stats: {
    totalSubmitted: number
    exactCacheHits: number
    perceptualCacheHits: number
    newlyAnalyzed: number
    externalCallsMade: number
  }
  tokenUsage?: {
    totalTokens: number | null
    inputTokens: number | null
    cachedInputTokens: number | null
  }
}

export interface NeuralSaveCinematographyInput {
  expectedAccountId: string
  scope: 'user' | 'artist' | 'project'
  targetId: string | null
  title: string
  category: string
  knowledge: NeuralCinematographyKnowledge
  confirmImmediately?: boolean
}

export interface NeuralMusicalSegmentAnalysis {
  index: number
  startSec: number
  endSec: number
  durationSec: number
  trigger: NeuralMusicalTrigger
  labelPt: string
  energy: NeuralEnergyLevel
  emotionalTone: string[]
  requiresLipSync: boolean
  hasVocal: boolean
  activeInstruments: string[]
  lyricSnippet: string
}

export interface NeuralPlannedShotRecommendation {
  segmentIndex: number
  startSec: number
  endSec: number
  trigger: NeuralMusicalTrigger
  energy: NeuralEnergyLevel
  layer: NeuralApplicationLayer
  recommendedEngine: NeuralRecommendedEngine
  memoryId: string | null
  memoryTitle: string | null
  framing: NeuralFramingType
  framingLabel: string
  cameraPosition: string
  suggestedCameraMotion: string
  suggestedDurationSec: { min: number; max: number }
  adaptedDirective: string
  continuityLockNote: string
  confidence: number
  diversityReason: string
}

export interface NeuralCinematographyPlanInput {
  expectedAccountId: string
  projectId: string
  trackId?: string | null
  artistStyleHint?: string | null
  bandInstruments?: string[]
  hasInstrumentalAudio2?: boolean
}

export interface NeuralCinematographyPlanResult {
  projectId: string
  channelId: string | null
  bpm: number | null
  durationSec: number
  musicalStructure: NeuralMusicalSegmentAnalysis[]
  layerARecommendations: NeuralPlannedShotRecommendation[]
  layerBRecommendations: NeuralPlannedShotRecommendation[]
  memoriesConsidered: number
  memoriesSelected: Array<{ id: string; title: string; scope: 'user' | 'artist' | 'project'; score: number }>
  localSufficiencyScore: number
  needsExternalReasoning: boolean
  externalReasoningReason: string | null
  compactPromptBrief: string
  continuityLocksApplied: string[]
}

export interface NeuralDecisionFeedbackInput {
  expectedAccountId: string
  projectId: string
  channelId?: string | null
  decision: 'approved' | 'rejected' | 'replaced'
  tier: NeuralKnowledgeTier
  memoryId?: string | null
  framing?: NeuralFramingType | null
  trigger?: NeuralMusicalTrigger | null
  engine?: NeuralRecommendedEngine | null
  instrument?: string | null
  note?: string | null
}

export interface NeuralDecisionFeedbackResult {
  recorded: boolean
  tier: NeuralKnowledgeTier
  promotedCandidateId: string | null
  message: string
}

export interface NeuralCinematographyMetricsSnapshot {
  enabled: boolean
  imagesAnalyzedCount: number
  memoriesCreatedCount: number
  memoriesReusedCount: number
  duplicateAnalysesAvoidedCount: number
  similarAnalysesReusedCount: number
  externalAiRequestsCount: number
  reportedExternalTokens: {
    totalTokens: number
    inputTokens: number
    cachedInputTokens: number
    callsWithReportedTokens: number
    callsWithoutReportedTokens: number
  }
  decisionFeedback: {
    approved: number
    rejected: number
    replaced: number
    oneOffCorrections: number
    approvalRate: number | null
  }
  indexCoverage: {
    structuredMemoriesConfirmed: number
    structuredMemoriesCandidate: number
    instrumentsIndexed: string[]
    framingsIndexed: string[]
    contextsIndexed: string[]
  }
  preferenceEvolution: {
    topFramings: Array<{ key: string; label: string; approvals: number; rejections: number; uses: number }>
    topInstruments: Array<{ key: string; count: number }>
    topEngines: Array<{ key: string; count: number }>
    recentDecisions: Array<{
      at: string
      decision: 'approved' | 'rejected' | 'replaced'
      tier: NeuralKnowledgeTier
      summary: string
    }>
  }
  honestyNote: string
}

export interface NeuralObsidianExportInput {
  expectedAccountId: string
  scope: 'user' | 'artist' | 'project'
  targetId: string | null
  vaultFolderPath?: string | null
}

export interface NeuralObsidianExportResult {
  notes: Array<{ fileName: string; markdown: string }>
  writtenFiles: string[]
  exportedCount: number
}

export interface NeuralObsidianImportInput {
  expectedAccountId: string
  scope: 'user' | 'artist' | 'project'
  targetId: string | null
  markdownNotes: Array<{ fileName: string; markdown: string }>
}

export interface NeuralObsidianImportResult {
  created: number
  duplicates: number
  conflicts: number
  failed: number
}

/**
 * Formata uma memória cinematográfica estruturada em texto legível e revisável pelo humano,
 * separando claramente o que foi OBSERVADO na foto das INFERÊNCIAS de aplicação e restrições.
 */
export function formatCinematographyRuleText(knowledge: NeuralCinematographyKnowledge): string {
  const obs = knowledge.observed
  const inf = knowledge.inferred
  const triggersLabel = inf.musicalTriggers
    .map((t) => NEURAL_MUSICAL_TRIGGER_LABELS_PT[t] ?? t)
    .join(', ')
  const energyLabel = inf.energyRange
    .map((e) => NEURAL_ENERGY_LABELS_PT[e] ?? e)
    .join(' / ')
  const engineLabel =
    inf.recommendedEngine === 'comfy_audio2'
      ? 'ComfyUI (Áudio 2 na batida)'
      : inf.recommendedEngine === 'atlas_flow'
        ? 'Atlas Flow (Veo 3 atmosférico)'
        : 'Camada A (LipSync)'
  const instruments = obs.instrumentsVisible.length > 0 ? obs.instrumentsVisible.join(', ') : 'geral'
  const constraints = inf.continuityConstraints.slice(0, 4).join(' ')

  return [
    knowledge.techniqueSummary.trim(),
    `[Observado] Enquadramento: ${obs.framingLabel} (${obs.cameraPosition}, altura ${obs.cameraHeight}, ângulo ${obs.cameraAngle}, foco ${obs.depthOfField}). Composição: ${obs.composition}. Ação/expressão: ${obs.subjectsAndActions}. Interação artista-plateia: ${obs.artistAudienceInteraction}. Luz/atmosfera: ${obs.lightingAndAtmosphere}. Elementos: ${instruments}.`,
    `[Inferência/Aplicação] Gatilhos musicais: ${triggersLabel}. Energia: ${energyLabel}. Movimento sugerido: ${inf.suggestedCameraMotion}. Duração sugerida: ${inf.suggestedDurationSec.min}–${inf.suggestedDurationSec.max}s (ajustável à música). Motor: ${engineLabel}.`,
    `[Continuidade] ${constraints}`,
  ]
    .join('\n')
    .slice(0, 3900)
}

export function validateCinematographyKnowledge(raw: unknown): NeuralCinematographyKnowledge | null {
  const parsed = NeuralCinematographyKnowledgeSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}
