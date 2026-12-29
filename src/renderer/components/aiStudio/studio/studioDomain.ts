import type {
  AiStudioActiveOperationRecord,
  AiStudioConceptLockState,
  AiStudioIpcAsyncJob,
  AiStudioIpcCreateRunInput,
  AiStudioIpcHubData,
  AiStudioIpcRunSummary,
  AiStudioIpcStoryboardScene,
  AiStudioIpcWorkspaceSnapshot,
  AiStudioOperationKind,
  ArtistIdentitySummaryCard,
  FlowMediaPipelineStage,
  OperationalDiagnosticRecord,
  OperationalOccurrenceStatus,
  ReferenceBatchItemState,
  ReferenceBatchRecord,
  SceneFrameBatchItemState,
  SceneFrameBatchRecord,
} from '@shared/aiStudio/ipcTypes'
import {
  evaluateSceneFrameLtx25Eligibility,
  type SceneFrameLtx25Eligibility,
} from '@shared/aiStudio/sceneFrameQcGate'
import {
  getLtxVersionSpec,
  resolveProductionLtxPreset,
  type LtxOperationalPresetId,
} from '@shared/aiStudio/ltxVersionCatalog'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '@shared/aiStudio/flowImageModels'
import { isLegacyArtificialFlowFinancialBlock } from '@shared/aiStudio/flowAccountCapabilities'
import {
  COMFY_SCENE_STATE_LABELS,
  DEFAULT_COMFY_SCENE_CONCURRENCY,
  type ComfySceneBatchItemState,
  type ComfySceneBatchRecord,
} from '@shared/aiStudio/comfySceneBatch'

export function formatLtxPresetShortLabel(preset?: string | null): string {
  const resolved = resolveProductionLtxPreset(preset)
  return getLtxVersionSpec(resolved).shortLabel
}

export function formatLtxPresetFullLabel(preset?: string | null): string {
  const resolved = resolveProductionLtxPreset(preset)
  if (resolved === 'ltx-2.3-hq-a') return 'LTX-2.3 High Quality HQ-A (1600×896)'
  if (resolved === 'ltx-2.3-hq-b') return 'LTX-2.3 HQ-B Cinematic (1920×1088)'
  if (resolved === 'ltx-2.3-hq-c') return 'LTX-2.3 HQ-C Ultra Cinematic DEV (1600×896 · Experimental)'
  return 'LTX-2.3 Original (1280×704)'
}
import {
  engineForStoryboardCategory,
  resolveStoryboardSceneCategory,
  type StoryboardPlanningStage,
  type StoryboardSceneCategory,
  type StoryboardVideoEngine,
} from '@shared/aiStudio/storyboardEngine'
import type {
  AiStudioAutonomyLevel,
  AiStudioFinalizationMode,
  AiStudioGenerationMode,
  AiStudioGenerationReferenceAuditRecord,
  AiStudioProductionFormat,
  AiStudioProductionState,
  AiStudioSceneAssetRecord,
} from '@shared/aiStudio/types'
import {
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
} from '@shared/agents/claude'
import {
  DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
  type ProductionCreativeFreedomPermissions,
} from '@shared/creativeEngine/sessionContracts'
import {
  normalizeBrollResolutionStrategy,
  normalizePrimaryAiDirectorConfig,
  type AiStudioBrollResolutionStrategy,
  type AiStudioLipsyncCutDurationConfig,
  type AiStudioPrimaryDirectorConfig,
} from '@shared/aiStudio/productionDirectorConfig'
import {
  isRequiredInitialReferenceNode,
  type VisualReferenceDependencyNode,
} from '@shared/aiStudio/visualDependencyEngine'
import {
  hasConfirmedRemoteFlowProcessing,
  mapCheckpointToFlowPipelineStage,
} from '@shared/aiStudio/flowOperationalState'
import {
  isManualFlowSceneToGenerate,
  resolveManualFlowSceneStatusFromAssets,
} from '@shared/aiStudio/manualFlowKit'
import type { StudioTone } from './studioDesign'

export type StudioModuleId =
  | 'overview'
  | 'music'
  | 'direction'
  | 'references'
  | 'storyboard'
  | 'flow_kit'
  | 'production'
  | 'editing'
  | 'export'

export type HubStatusBucket =
  | 'all'
  | 'in_progress'
  | 'queued'
  | 'paused'
  | 'needs_review'
  | 'completed'
  | 'error'

export type ReferenceCategoryKey =
  | 'all'
  | 'official_identity'
  | 'singer'
  | 'musicians'
  | 'full_band'
  | 'wardrobe'
  | 'instruments'
  | 'microphone'
  | 'scenarios'
  | 'perspectives'
  | 'stage_master'
  | 'narrative'

export type StoryboardFilterKey =
  | 'all'
  | 'singer'
  | 'band'
  | 'broll'
  | 'waiting'
  | 'running'
  | 'approved'
  | 'rejected'
  | 'error'

export interface ArtisticDirectionPresetOption {
  id:
  | 'auto'
  | 'live_big_stage'
  | 'cinematic_dvd'
  | 'acoustic_session'
  | 'studio_performance'
  | 'outdoor_performance'
  | 'worship'
  | 'narrative_clip'
  | 'hybrid_clip'
  | 'cinematic_music_video'
  | 'custom'
  label: string
  description: string
  mappedFormat: AiStudioProductionFormat
  supportsStageOptions: boolean
}

export const ARTISTIC_DIRECTION_PRESETS: readonly ArtisticDirectionPresetOption[] = [
  {
    id: 'auto',
    label: 'Automático — IA decide conforme a música',
    description: 'Os agentes analisam letra, energia, arranjo e identidade do artista para propor o formato ideal.',
    mappedFormat: 'ai_decides',
    supportsStageOptions: true,
  },
  {
    id: 'live_big_stage',
    label: 'Show ao vivo',
    description: 'Estrutura de concerto ao vivo, iluminação cênica marcante e cobertura multicâmera.',
    mappedFormat: 'live_show',
    supportsStageOptions: true,
  },
  {
    id: 'cinematic_dvd',
    label: 'DVD',
    description: 'Estética de gravação de DVD musical premium, fotografia polida, palco cenográfico e cortes musicais.',
    mappedFormat: 'live_show',
    supportsStageOptions: true,
  },
  {
    id: 'acoustic_session',
    label: 'Sessão acústica',
    description: 'Ambiente intimista, proximidade emocional, texturas orgânicas e iluminação acolhedora.',
    mappedFormat: 'acoustic',
    supportsStageOptions: true,
  },
  {
    id: 'studio_performance',
    label: 'Performance em estúdio',
    description: 'Gravação em estúdio musical profissional, luz controlada e foco técnico na interpretação.',
    mappedFormat: 'studio',
    supportsStageOptions: true,
  },
  {
    id: 'worship',
    label: 'Worship',
    description: 'Atmosfera congregacional e contemplativa, luz volumétrica suave e foco na entrega vocal.',
    mappedFormat: 'live_show',
    supportsStageOptions: true,
  },
  {
    id: 'narrative_clip',
    label: 'Clipe narrativo',
    description: 'História visual cinematográfica conectada à letra e à emoção da música.',
    mappedFormat: 'narrative',
    supportsStageOptions: false,
  },
  {
    id: 'hybrid_clip',
    label: 'Clipe híbrido',
    description: 'Equilíbrio entre performance musical do artista/banda e cenas narrativas ou atmosféricas.',
    mappedFormat: 'hybrid',
    supportsStageOptions: true,
  },
  {
    id: 'cinematic_music_video',
    label: 'Cinematográfico',
    description: 'Linguagem de cinema com direção de arte autoral, lentes anamórficas e narrativa visual.',
    mappedFormat: 'cinematic',
    supportsStageOptions: false,
  },
  {
    id: 'outdoor_performance',
    label: 'Performance ao ar livre',
    description: 'Locação externa natural ou urbana com luz atmosférica e amplitude cinematográfica.',
    mappedFormat: 'cinematic',
    supportsStageOptions: true,
  },
  {
    id: 'custom',
    label: 'Personalizado',
    description: 'Defina livremente a estética, locações, figurino e atmosfera desejada nas observações.',
    mappedFormat: 'hybrid',
    supportsStageOptions: true,
  },
] as const

export type EditorialFormatChoice = 'performance' | 'narrative' | 'hybrid'

export const EDITORIAL_FORMAT_OPTIONS: ReadonlyArray<{
  id: EditorialFormatChoice
  label: string
  description: string
}> = [
  {
    id: 'performance',
    label: 'Performance musical',
    description: 'Foco predominante no cantor e na banda executando a música em sincronia.',
  },
  {
    id: 'narrative',
    label: 'Narrativo',
    description: 'História visual conduzida por cenas dramáticas e B-rolls integrados à letra.',
  },
  {
    id: 'hybrid',
    label: 'Híbrido — Performance + Narrativa',
    description: 'Equilíbrio entre interpretação musical sincronizada e cenas narrativas cinematográficas.',
  },
] as const

export interface StageDirectionOptions {
  fullBand: boolean
  singerMovement: boolean
  audience: boolean
  multicam: boolean
  stageLighting: boolean
  cinematicIntro: boolean
}

export interface StudioCreationDefaults {
  presentationStyle: ArtisticDirectionPresetOption['id']
  editorialFormat: EditorialFormatChoice
  stageOptions: StageDirectionOptions
  aspectRatio: '16:9' | '9:16'
  primaryAiDirector: AiStudioPrimaryDirectorConfig
  /** @deprecated mantido somente para migração transparente de localStorage legado */
  aiOrchestrator?: 'claude' | 'codex' | 'antigravity'
  lipsyncCutDuration: AiStudioLipsyncCutDurationConfig
  brollResolutionStrategy: AiStudioBrollResolutionStrategy
  imageModel: string
  referenceImageModel: string
  sceneImageModel: string
  brollModel: string
  flowModality: 'auto' | 'free_only' | 'allow_paid'
  flowDownloadQuality: 'original' | '1080p' | '4k'
  lipsyncWorkflowPreset: LtxOperationalPresetId
  comfyScenePercent: number
  useNetworkVolume: boolean
  autoTemporaryPod: boolean
  preferredGpuId: string
  autonomyLevel: AiStudioAutonomyLevel
  sceneGenerationMode: AiStudioGenerationMode
  referenceGenerationMode: AiStudioGenerationMode
  finalizationMode: AiStudioFinalizationMode
  editingDirectorProvider: EditingDirectorProvider
  editingDirectorAutonomyMode: EditingDirectorAutonomyMode
  creativeFreedom: ProductionCreativeFreedomPermissions
}

export function isLiveShowPresentationPreset(
  presetId: ArtisticDirectionPresetOption['id'],
): boolean {
  return presetId === 'live_big_stage' || presetId === 'cinematic_dvd' || presetId === 'worship'
}

export const DEFAULT_CREATION_PREFERENCES: StudioCreationDefaults = {
  presentationStyle: 'auto',
  editorialFormat: 'hybrid',
  stageOptions: {
    fullBand: true,
    singerMovement: true,
    audience: false,
    multicam: true,
    stageLighting: true,
    cinematicIntro: true,
  },
  aspectRatio: '16:9',
  primaryAiDirector: {
    provider: 'antigravity',
    model: null,
    effort: null,
  },
  lipsyncCutDuration: {
    mode: 'intelligent',
    targetDurationSec: null,
    maxDurationSec: null,
  },
  brollResolutionStrategy: 'editor_ai',
  imageModel: DEFAULT_AI_STUDIO_IMAGE_MODEL,
  referenceImageModel: DEFAULT_AI_STUDIO_IMAGE_MODEL,
  sceneImageModel: DEFAULT_AI_STUDIO_IMAGE_MODEL,
  brollModel: '',
  flowModality: 'auto',
  flowDownloadQuality: 'original',
  lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
  comfyScenePercent: 80,
  useNetworkVolume: false,
  autoTemporaryPod: false,
  preferredGpuId: '',
  autonomyLevel: 'concept_and_refs',
  finalizationMode: 'review_before_export',
  editingDirectorProvider: 'antigravity',
  editingDirectorAutonomyMode: 'assisted',
  creativeFreedom: { ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM },
  sceneGenerationMode: 'automatic',
  referenceGenerationMode: 'automatic',
}

const CREATION_DEFAULTS_STORAGE_KEY = 'atlas.aiStudio.creationDefaults.v1'

export function loadCreationDefaults(): StudioCreationDefaults {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_CREATION_PREFERENCES, stageOptions: { ...DEFAULT_CREATION_PREFERENCES.stageOptions } }
    }
    const raw = window.localStorage.getItem(CREATION_DEFAULTS_STORAGE_KEY)
    if (!raw) {
      return { ...DEFAULT_CREATION_PREFERENCES, stageOptions: { ...DEFAULT_CREATION_PREFERENCES.stageOptions } }
    }
    const parsed = JSON.parse(raw) as Partial<StudioCreationDefaults> & { lipsyncWorkflowPreset?: string }
    const fallbackImg = parsed.imageModel?.trim() || DEFAULT_CREATION_PREFERENCES.imageModel
    const normalizedPrimary =
      normalizePrimaryAiDirectorConfig(parsed.primaryAiDirector) ??
      (parsed.aiOrchestrator === 'claude' ||
      parsed.aiOrchestrator === 'codex' ||
      parsed.aiOrchestrator === 'antigravity'
        ? { provider: parsed.aiOrchestrator, model: null, effort: null }
        : { ...DEFAULT_CREATION_PREFERENCES.primaryAiDirector })
    const normalizedCutDuration: AiStudioLipsyncCutDurationConfig =
      parsed.lipsyncCutDuration?.mode === 'custom'
        ? {
            mode: 'custom',
            targetDurationSec: parsed.lipsyncCutDuration.targetDurationSec ?? 12,
            maxDurationSec: parsed.lipsyncCutDuration.maxDurationSec ?? null,
          }
        : {
            mode: 'intelligent',
            targetDurationSec: null,
            maxDurationSec: parsed.lipsyncCutDuration?.maxDurationSec ?? null,
          }
    return {
      ...DEFAULT_CREATION_PREFERENCES,
      ...parsed,
      primaryAiDirector: normalizedPrimary,
      lipsyncCutDuration: normalizedCutDuration,
      brollResolutionStrategy: normalizeBrollResolutionStrategy(
        parsed.brollResolutionStrategy,
        DEFAULT_CREATION_PREFERENCES.brollResolutionStrategy,
      ),
      imageModel: fallbackImg,
      referenceImageModel: parsed.referenceImageModel?.trim() || fallbackImg,
      sceneImageModel: parsed.sceneImageModel?.trim() || fallbackImg,
      lipsyncWorkflowPreset: resolveProductionLtxPreset(parsed.lipsyncWorkflowPreset),
      editingDirectorProvider: normalizeEditingDirectorProvider(
        parsed.editingDirectorProvider,
        normalizedPrimary.provider,
      ),
      editingDirectorAutonomyMode: normalizeEditingDirectorAutonomyMode(
        parsed.editingDirectorAutonomyMode,
        DEFAULT_CREATION_PREFERENCES.editingDirectorAutonomyMode,
      ),
      stageOptions: {
        ...DEFAULT_CREATION_PREFERENCES.stageOptions,
        ...(parsed.stageOptions ?? {}),
      },
      creativeFreedom: {
        ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
        ...(parsed.creativeFreedom ?? {}),
      },
    }
  } catch {
    return { ...DEFAULT_CREATION_PREFERENCES, stageOptions: { ...DEFAULT_CREATION_PREFERENCES.stageOptions } }
  }
}

export function saveCreationDefaults(prefs: StudioCreationDefaults): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(CREATION_DEFAULTS_STORAGE_KEY, JSON.stringify(prefs))
    }
  } catch {
    /* ignora falha de armazenamento local */
  }
}

export function buildArtisticDirectionBrief(input: {
  presentationStyle: ArtisticDirectionPresetOption['id']
  editorialFormat: EditorialFormatChoice
  stageOptions: StageDirectionOptions
  customNotes: string
  flowDownloadQuality?: 'original' | '1080p' | '4k'
  useNetworkVolume?: boolean
  autoTemporaryPod?: boolean
}): { requestedFormat: AiStudioProductionFormat; userCreativeNotes: string } {
  const preset =
    ARTISTIC_DIRECTION_PRESETS.find((p) => p.id === input.presentationStyle) ??
    ARTISTIC_DIRECTION_PRESETS[0]!
  const editorial =
    EDITORIAL_FORMAT_OPTIONS.find((e) => e.id === input.editorialFormat) ??
    EDITORIAL_FORMAT_OPTIONS[2]!

  let requestedFormat: AiStudioProductionFormat = preset.mappedFormat
  if (input.presentationStyle === 'auto') {
    requestedFormat = 'ai_decides'
  } else if (input.editorialFormat === 'narrative' && preset.id === 'cinematic_music_video') {
    requestedFormat = 'narrative'
  } else if (input.editorialFormat === 'hybrid' && preset.id === 'custom') {
    requestedFormat = 'hybrid'
  }

  const lines: string[] = [
    `Estilo de apresentação: ${preset.label}.`,
    `Formato editorial: ${editorial.label}.`,
  ]

  if (preset.supportsStageOptions) {
    const isLivePreset = isLiveShowPresentationPreset(preset.id)
    const enabled: string[] = []
    if (input.stageOptions.fullBand) enabled.push('banda completa')
    if (input.stageOptions.singerMovement) enabled.push('movimentação natural do cantor')
    if (input.stageOptions.audience) {
      enabled.push(isLivePreset ? 'plateia real presente e engajada' : 'plateia presente')
    }
    if (input.stageOptions.multicam) enabled.push('direção multicâmera')
    if (input.stageOptions.stageLighting) enabled.push('iluminação de palco elaborada')
    if (input.stageOptions.cinematicIntro) enabled.push('introdução cinematográfica')
    if (enabled.length > 0) {
      lines.push(`Elementos de direção desejados: ${enabled.join(', ')}.`)
    }
    if (!input.stageOptions.audience && !isLivePreset) {
      lines.push('Sem plateia visível, salvo se estritamente essencial à narrativa.')
    }
  }

  if (input.customNotes.trim()) {
    lines.push(`Observações do diretor: ${input.customNotes.trim()}`)
  }

  return {
    requestedFormat,
    userCreativeNotes: lines.join('\n'),
  }
}

export function buildCreateRunPayload(input: {
  projectId: string | null
  projectName: string
  channelId: string | null
  audioFilePath: string | null
  officialLyrics: string
  sunoStyle: string
  projectFolderPath: string | null
  projectFolderCustomized?: boolean
  existingProjectFolderPath?: string | null
  presentationStyle: ArtisticDirectionPresetOption['id']
  editorialFormat: EditorialFormatChoice
  stageOptions: StageDirectionOptions
  customNotes: string
  aspectRatio: '16:9' | '9:16'
  primaryAiDirector?: AiStudioPrimaryDirectorConfig | null
  lipsyncCutDuration?: AiStudioLipsyncCutDurationConfig | null
  brollResolutionStrategy?: AiStudioBrollResolutionStrategy
  imageModel: string
  referenceImageModel?: string
  sceneImageModel?: string
  brollModel: string
  lipsyncWorkflowPreset?: LtxOperationalPresetId
  comfyScenePercent?: number
  flowModality?: 'auto' | 'free_only' | 'allow_paid'
  flowDownloadQuality?: 'original' | '1080p' | '4k'
  flowImageResolution?: string | null
  flowVideoResolution?: string | null
  useNetworkVolume?: boolean
  autoTemporaryPod?: boolean
  preferredGpuId?: string | null
  autonomyLevel: AiStudioAutonomyLevel
  finalizationMode?: AiStudioFinalizationMode
  editingDirectorProvider?: EditingDirectorProvider
  editingDirectorAutonomyMode?: EditingDirectorAutonomyMode
  creativeFreedom?: ProductionCreativeFreedomPermissions
  /** Quando definido, controla se a análise musical inicia após criar. Se omitido, segue o modo normal da produção (automático fora do piloto supervisionado). */
  startAnalysisOnCreate?: boolean
  sceneGenerationMode?: AiStudioGenerationMode
  referenceGenerationMode?: AiStudioGenerationMode
}): AiStudioIpcCreateRunInput {
  const direction = buildArtisticDirectionBrief({
    presentationStyle: input.presentationStyle,
    editorialFormat: input.editorialFormat,
    stageOptions: input.stageOptions,
    customNotes: input.customNotes,
  })
  const brollStrategy: AiStudioBrollResolutionStrategy =
    input.brollResolutionStrategy ??
    (typeof input.comfyScenePercent === 'number' && input.comfyScenePercent < 100
      ? 'initial_batch'
      : 'editor_ai')
  // CONF-P05-QUOTA-01: em `editor_ai`, NUNCA impor cota fixa de 100% ComfyUI / 0% B-roll;
  // as performances necessárias são decididas pelo Mapa Inteligente de Cobertura (P05).
  // Em `initial_batch`, preserva integralmente a distribuição percentual escolhida.
  const comfyPct =
    brollStrategy === 'editor_ai'
      ? null
      : typeof input.comfyScenePercent === 'number' && Number.isFinite(input.comfyScenePercent)
        ? Math.max(0, Math.min(100, Math.round(input.comfyScenePercent)))
        : 80
  const brollPct = comfyPct == null ? null : 100 - comfyPct
  const destination = resolveNewProductionDestinationState({
    audioFilePath: input.audioFilePath,
    projectFolderPath: input.projectFolderPath,
    isFolderCustomized: Boolean(input.projectFolderCustomized),
    existingProjectFolderPath: input.projectId ? input.existingProjectFolderPath : null,
  })
  const resolvedRefImageModel = input.referenceImageModel?.trim() || input.imageModel.trim() || undefined
  const resolvedSceneImageModel =
    input.sceneImageModel?.trim() || input.imageModel.trim() || resolvedRefImageModel
  const normalizedPrimaryAi = normalizePrimaryAiDirectorConfig(input.primaryAiDirector)
  const resolvedEditingProvider =
    input.editingDirectorProvider != null
      ? normalizeEditingDirectorProvider(input.editingDirectorProvider, 'manual')
      : normalizedPrimaryAi?.stageOverrides?.editing?.provider ??
        normalizedPrimaryAi?.provider ??
        'antigravity'
  const normalizedCutDuration: AiStudioLipsyncCutDurationConfig =
    input.lipsyncCutDuration?.mode === 'custom'
      ? {
          mode: 'custom',
          targetDurationSec: input.lipsyncCutDuration.targetDurationSec ?? null,
          maxDurationSec: input.lipsyncCutDuration.maxDurationSec ?? null,
        }
      : {
          mode: 'intelligent',
          targetDurationSec: null,
          maxDurationSec: input.lipsyncCutDuration?.maxDurationSec ?? null,
        }
  return {
    projectId: input.projectId || null,
    projectName: input.projectId ? undefined : input.projectName.trim() || undefined,
    channelId: input.channelId || null,
    audioFilePath: input.audioFilePath || null,
    officialLyrics: input.officialLyrics.trim() || undefined,
    sunoStyle: input.sunoStyle.trim() || undefined,
    userCreativeNotes: direction.userCreativeNotes,
    requestedFormat: direction.requestedFormat,
    aspectRatio: input.aspectRatio,
    autonomyLevel: input.autonomyLevel,
    lipsyncWorkflowPreset: resolveProductionLtxPreset(input.lipsyncWorkflowPreset),
    imageModel: resolvedRefImageModel,
    referenceImageModel: resolvedRefImageModel,
    sceneImageModel: resolvedSceneImageModel,
    brollModel: input.brollModel.trim() || undefined,
    projectFolderPath: destination.effectiveFolderPath || null,
    projectFolderCustomized: destination.isCustomized,
    requestedComfyScenePercent: comfyPct,
    requestedBrollScenePercent: brollPct,
    sceneGenerationMode: input.sceneGenerationMode ?? 'automatic',
    referenceGenerationMode: input.referenceGenerationMode ?? 'automatic',
    ...(typeof input.startAnalysisOnCreate === 'boolean'
      ? { startAnalysisOnCreate: input.startAnalysisOnCreate }
      : {}),
    productionConfig: {
      presentationStyle: input.presentationStyle,
      editorialFormat: input.editorialFormat,
      ...(normalizedPrimaryAi ? { primaryAiDirector: normalizedPrimaryAi } : {}),
      lipsyncCutDuration: normalizedCutDuration,
      brollResolutionStrategy: brollStrategy,
      referenceImageModel: resolvedRefImageModel ?? null,
      sceneImageModel: resolvedSceneImageModel ?? null,
      flowImageResolution: input.flowImageResolution ?? null,
      flowVideoResolution: input.flowVideoResolution ?? null,
      flowModality: input.flowModality ?? 'auto',
      flowDownloadQuality: input.flowDownloadQuality ?? 'original',
      useNetworkVolume: input.useNetworkVolume ?? false,
      autoTemporaryPod: input.autoTemporaryPod ?? false,
      preferredGpuId: input.preferredGpuId?.trim() || null,
      destinationFolderSource: destination.source,
      finalizationMode: input.finalizationMode ?? 'review_before_export',
      editingDirectorProvider: resolvedEditingProvider,
      editingDirectorAutonomyMode: normalizeEditingDirectorAutonomyMode(
        input.editingDirectorAutonomyMode,
        'assisted',
      ),
      creativeFreedom: {
        ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
        ...(input.creativeFreedom ?? {}),
      },
    },
  }
}

/** Rótulo curto de quem gera as mídias no Google Flow. */
export function translateGenerationMode(mode?: AiStudioGenerationMode | null): string {
  return mode === 'manual_flow' ? 'Manual (você gera no Flow)' : 'Automático (Atlas gera no Flow)'
}

export function translateProductionState(
  state?: AiStudioProductionState | string | null,
): { label: string; shortLabel: string; tone: StudioTone; stageOrder: number } {
  switch (state) {
    case 'draft':
      return { label: 'Rascunho', shortLabel: 'Rascunho', tone: 'neutral', stageOrder: 1 }
    case 'analyzing':
      return { label: 'Analisando música', shortLabel: 'Análise musical', tone: 'active', stageOrder: 2 }
    case 'concept_review':
      return { label: 'Aguardando aprovação de conceito', shortLabel: 'Revisão criativa', tone: 'warning', stageOrder: 3 }
    case 'planning':
      return { label: 'Planejando direção e cenas', shortLabel: 'Planejamento', tone: 'active', stageOrder: 4 }
    case 'reference_review':
      return { label: 'Aguardando revisão de referências', shortLabel: 'Referências visuais', tone: 'warning', stageOrder: 5 }
    case 'generating':
      return { label: 'Produzindo mídia', shortLabel: 'Em produção', tone: 'active', stageOrder: 6 }
    case 'quality_review':
      return { label: 'Em revisão de qualidade', shortLabel: 'Controle de qualidade', tone: 'warning', stageOrder: 7 }
    case 'editing':
      return { label: 'Montagem em andamento', shortLabel: 'Edição', tone: 'active', stageOrder: 8 }
    case 'ready_for_review':
      return { label: 'Pronta para revisão final', shortLabel: 'Aguardando revisão', tone: 'info', stageOrder: 9 }
    case 'exported':
      return { label: 'Projeto finalizado', shortLabel: 'Finalizado', tone: 'success', stageOrder: 10 }
    case 'paused':
      return { label: 'Pausada', shortLabel: 'Pausada', tone: 'warning', stageOrder: 0 }
    case 'blocked':
      return { label: 'Cancelada', shortLabel: 'Cancelada', tone: 'neutral', stageOrder: 0 }
    case 'failed':
      return { label: 'Atenção necessária', shortLabel: 'Com erro', tone: 'danger', stageOrder: 0 }
    default:
      return { label: 'Em preparação', shortLabel: 'Preparação', tone: 'neutral', stageOrder: 1 }
  }
}

export function translateProductionFormat(format?: AiStudioProductionFormat | string | null): string {
  switch (format) {
    case 'ai_decides':
      return 'Direção automática'
    case 'live_show':
      return 'Show ao vivo / Palco'
    case 'studio':
      return 'Performance em estúdio'
    case 'acoustic':
      return 'Sessão acústica'
    case 'narrative':
      return 'Narrativo'
    case 'cinematic':
      return 'Videoclipe cinematográfico'
    case 'hybrid':
      return 'Híbrido'
    case 'documentary':
      return 'Documental'
    default:
      return 'Direção musical'
  }
}

export function translateAutonomyLevel(level?: AiStudioAutonomyLevel | string | null): string {
  switch (level) {
    case 'step_by_step':
      return 'Modo Manual'
    case 'concept_and_refs':
      return 'Modo Guiado'
    case 'autonomous_bounded':
      return 'Modo Autônomo'
    default:
      return 'Modo Guiado'
  }
}

export function translateFinalizationMode(
  mode?: AiStudioFinalizationMode | string | null,
): string {
  switch (mode) {
    case 'auto_export':
      return 'Exportação automática'
    case 'review_before_export':
      return 'Revisar antes de exportar'
    default:
      return 'Revisar antes de exportar'
  }
}

export function translateJobToolName(toolName: string): string {
  switch (toolName) {
    case 'flow_generate_image':
      return 'Geração de imagem (Google Flow)'
    case 'flow_generate_scene_frame':
      return 'Frame inicial de cena (Google Flow)'
    case 'flow_generate_video':
    case 'flow_generate_broll':
      return 'Vídeo B-roll (Veo)'
    case 'comfy_lipsync':
    case 'comfy_lipsync_batch':
    case 'comfy_generate_lipsync':
      return 'Performance sincronizada (ComfyUI LTX-2.3)'
    default:
      return 'Tarefa de produção'
  }
}

export function translateJobStatus(status: string): { label: string; tone: StudioTone; active: boolean } {
  switch (status) {
    case 'queued':
      return { label: 'Na fila', tone: 'info', active: true }
    case 'running':
      return { label: 'Em execução', tone: 'active', active: true }
    case 'awaiting_provider':
      return { label: 'Processando no provedor', tone: 'active', active: true }
    case 'downloading':
      return { label: 'Baixando mídia', tone: 'active', active: true }
    case 'reconciling':
      return { label: 'Verificando resultado', tone: 'warning', active: true }
    case 'completed':
      return { label: 'Concluído', tone: 'success', active: false }
    case 'failed':
      return { label: 'Falhou', tone: 'danger', active: false }
    case 'cancelled':
      return { label: 'Cancelado', tone: 'neutral', active: false }
    case 'uncertain':
    case 'uncertain_needs_reconciliation':
      return { label: 'Aguardando confirmação', tone: 'warning', active: false }
    default:
      return { label: 'Pendente', tone: 'neutral', active: false }
  }
}

export function isJobActiveStatus(status: string): boolean {
  return (
    status === 'queued' ||
    status === 'running' ||
    status === 'awaiting_provider' ||
    status === 'downloading' ||
    status === 'reconciling'
  )
}

/**
 * Geração de imagens no Google Flow (`flow_generate_image`) não exige confirmação manual
 * de cobrança nem reserva contábil bloqueante na interface.
 */
export function requiresManualBillingConfirmation(entry: {
  status: string
  toolName: string
}): boolean {
  return (
    entry.status === 'uncertain_needs_reconciliation' &&
    entry.toolName !== 'flow_generate_image'
  )
}

export interface HubRunOccurrenceItem {
  id: string
  timestamp: string
  status: OperationalOccurrenceStatus
  stageLabel: string
  domainLabel: string
  code: string
  title: string
  automaticActionTaken: string
  recommendedHumanAction: string | null
  resolutionNote: string | null
  rawErrorExcerpt: string | null
  sceneId: string | null
  sceneNumber: number | null
  jobId: string | null
  isUnexpectedCostAlert: boolean
}

export interface HubRunOccurrencesViewModel {
  items: HubRunOccurrenceItem[]
  totalCount: number
  actionRequiredCount: number
  autoRecoveringCount: number
  resolvedCount: number
  hasActiveCostGuard: boolean
  hasRealBlocker: boolean
  /** Indicador discreto para o card principal da Central de Produções (sem blocos vermelhos técnicos). */
  cardIndicator: {
    kind: 'action_required' | 'auto_recovering' | 'resolved_history'
    label: string
    secondaryLabel: string | null
    tone: StudioTone
    count: number
    tooltip: string
  } | null
}

const OCCURRENCE_STAGE_LABELS: Record<string, string> = {
  music_analysis: 'Análise musical',
  creative_direction: 'Direção criativa',
  art_direction: 'Direção de arte',
  references: 'Referências visuais',
  storyboard: 'Storyboard',
  frames: 'Frames iniciais',
  broll: 'Vídeos B-roll',
  performances: 'Performances LTX',
  qc: 'Controle de qualidade',
  editing: 'Edição',
  export: 'Exportação',
  storage: 'Armazenamento',
  queue: 'Fila de execução',
  runtime: 'Execução',
}

function translateOccurrenceDomainLabel(
  diag: Pick<OperationalDiagnosticRecord, 'failureDomain' | 'isUnexpectedCostAlert' | 'code'>,
): string {
  if (diag.code === 'FLOW_INSUFFICIENT_CREDITS' || diag.code === 'FLOW_PLAN_BENEFIT_EXHAUSTED') {
    return 'Limite da conta Flow'
  }
  if (
    diag.isUnexpectedCostAlert ||
    diag.code === 'BUDGET_LIMIT_REACHED' ||
    diag.code === 'BUDGET_AUTHORIZATION_REQUIRED'
  ) {
    return 'Orçamento RunPod'
  }
  if (diag.code === 'FREE_MODALITY_BECAME_PAID' || diag.code === 'FREE_MODALITY_UNAVAILABLE') {
    return 'Histórico Google Flow'
  }
  switch (diag.failureDomain) {
    case 'provider_transient':
      return 'Provedor (transitório)'
    case 'provider_quota_or_auth':
      return 'Conta / Autorização'
    case 'storage':
      return 'Armazenamento'
    case 'artistic_qc':
      return 'QC Artístico'
    case 'infrastructure':
      return 'Infraestrutura'
    case 'validation':
    default:
      return 'Validação'
  }
}

function inferFallbackOccurrenceStatus(
  diag: OperationalDiagnosticRecord,
  summary: AiStudioIpcRunSummary,
): OperationalOccurrenceStatus {
  if (diag.occurrenceStatus) return diag.occurrenceStatus
  const st = summary.run.productionState
  if (st === 'exported' || summary.progress?.exportStatus === 'final_ready') {
    return 'resolved'
  }
  if (diag.recoverable && !diag.needsHumanIntervention) {
    return 'auto_recovering'
  }
  return 'action_required'
}

export function resolveHubRunOccurrences(
  summary: AiStudioIpcRunSummary,
): HubRunOccurrencesViewModel {
  const st = summary.run.productionState
  const rawDiags = summary.diagnostics ?? []
  const items: HubRunOccurrenceItem[] = rawDiags.map((diag) => {
    const isLegacyFlowBlock = isLegacyArtificialFlowFinancialBlock(
      `${diag.code} ${diag.rawErrorExcerpt ?? ''}`,
    )
    const status = isLegacyFlowBlock ? 'resolved' : inferFallbackOccurrenceStatus(diag, summary)
    const isUnexpectedCostAlert = Boolean(
      !isLegacyFlowBlock &&
        (diag.isUnexpectedCostAlert ||
          /\b(BUDGET_LIMIT_REACHED|BUDGET_AUTHORIZATION_REQUIRED)\b/i.test(
            `${diag.code} ${diag.rawErrorExcerpt ?? ''}`,
          )),
    )
    return {
      id: diag.id,
      timestamp: diag.timestamp,
      status,
      stageLabel: OCCURRENCE_STAGE_LABELS[diag.stage] ?? 'Execução',
      domainLabel: translateOccurrenceDomainLabel({
        failureDomain: diag.failureDomain,
        isUnexpectedCostAlert,
        code: diag.code,
      }),
      code: diag.code,
      title: diag.provedOrProbableCause,
      automaticActionTaken: diag.automaticActionTaken,
      recommendedHumanAction: isLegacyFlowBlock ? null : diag.recommendedHumanAction,
      resolutionNote:
        diag.resolutionNote ??
        (isLegacyFlowBlock
          ? 'Bloqueio financeiro legado do Google Flow superado pela política simplificada.'
          : null),
      rawErrorExcerpt: diag.rawErrorExcerpt,
      sceneId: diag.sceneId,
      sceneNumber: diag.sceneNumber,
      jobId: diag.jobId,
      isUnexpectedCostAlert,
    }
  })

  // Fallback seguro para snapshots antigos que tenham apenas run.errorMessage sem diagnostics[]
  if (items.length === 0 && summary.run.errorMessage?.trim()) {
    const rawMsg = summary.run.errorMessage.trim()
    const cleanMsg = rawMsg.replace(/^\[[A-Z0-9_]+\]\s*/i, '').trim()
    const isLegacyFlow = isLegacyArtificialFlowFinancialBlock(rawMsg)
    const isRunpodCost = /\b(BUDGET_LIMIT_REACHED|BUDGET_AUTHORIZATION_REQUIRED)\b/i.test(rawMsg)
    const isFlowRealLimit = /\b(FLOW_INSUFFICIENT_CREDITS|FLOW_PLAN_BENEFIT_EXHAUSTED)\b/i.test(
      rawMsg,
    )
    const isTransient =
      /FLOW_SESSION_BUSY|FLOW_DOWNLOAD_FAILED|FLOW_QUOTA_OR_LIMIT_REACHED|429|502|503|504|timeout|ECONNRESET/i.test(
        rawMsg,
      )
    const status: OperationalOccurrenceStatus =
      st === 'exported' || isLegacyFlow
        ? 'resolved'
        : isTransient && st !== 'failed'
          ? 'auto_recovering'
          : 'action_required'
    items.push({
      id: `run-err-${summary.run.id}`,
      timestamp: summary.run.updatedAt,
      status,
      stageLabel: st === 'exported' ? 'Exportação' : 'Execução',
      domainLabel: isRunpodCost
        ? 'Orçamento RunPod'
        : isFlowRealLimit
          ? 'Limite da conta Flow'
          : isLegacyFlow
            ? 'Histórico Google Flow'
            : isTransient
              ? 'Provedor (transitório)'
              : 'Execução',
      code: isRunpodCost
        ? 'BUDGET_LIMIT_REACHED'
        : isFlowRealLimit
          ? /FLOW_PLAN_BENEFIT_EXHAUSTED/i.test(rawMsg)
            ? 'FLOW_PLAN_BENEFIT_EXHAUSTED'
            : 'FLOW_INSUFFICIENT_CREDITS'
          : isLegacyFlow
            ? 'FREE_MODALITY_BECAME_PAID'
            : 'RUN_ERROR',
      title: isRunpodCost
        ? 'Orçamento de GPU RunPod atingido — revise o limite autorizado para continuar.'
        : isFlowRealLimit
          ? cleanMsg || 'O Google Flow informou saldo insuficiente ou benefício esgotado na conta conectada.'
          : isLegacyFlow
            ? 'Registro histórico de bloqueio financeiro legado do Google Flow (não bloqueante).'
            : cleanMsg || 'Ocorrência registrada durante a execução da produção.',
      automaticActionTaken: isRunpodCost
        ? 'Execução de GPU pausada antes de ultrapassar o orçamento USD autorizado.'
        : isFlowRealLimit
          ? 'Apenas a faixa afetada foi pausada sem trocar silenciosamente de modelo.'
          : 'Estado da produção preservado em checkpoint seguro.',
      recommendedHumanAction:
        status === 'action_required'
          ? isRunpodCost
            ? 'Abra a produção para revisar ou ampliar o orçamento USD autorizado do RunPod.'
            : isFlowRealLimit
              ? 'Escolha outro modelo disponível ou adicione créditos à conta Google Flow para retomar.'
              : 'Abra a produção para revisar o detalhe da ocorrência e retomar a etapa.'
          : null,
      resolutionNote:
        status === 'resolved'
          ? isLegacyFlow
            ? 'Bloqueio financeiro legado do Google Flow superado pela política simplificada.'
            : 'Produção concluída.'
          : null,
      rawErrorExcerpt: rawMsg,
      sceneId: null,
      sceneNumber: null,
      jobId: null,
      isUnexpectedCostAlert: isRunpodCost,
    })
  }

  const actionRequiredCount =
    summary.occurrences?.actionRequiredCount ??
    items.filter((i) => i.status === 'action_required').length
  const autoRecoveringCount =
    summary.occurrences?.autoRecoveringCount ??
    items.filter((i) => i.status === 'auto_recovering').length
  const resolvedCount =
    summary.occurrences?.resolvedCount ??
    items.filter((i) => i.status === 'resolved').length
  const totalCount = Math.max(items.length, summary.occurrences?.totalCount ?? 0)
  const hasActiveCostGuard = Boolean(
    summary.occurrences?.hasActiveCostGuard ||
      items.some((i) => i.status === 'action_required' && i.isUnexpectedCostAlert),
  )
  const hasRealBlocker = actionRequiredCount > 0 || st === 'failed'

  let cardIndicator: HubRunOccurrencesViewModel['cardIndicator'] = null
  if (actionRequiredCount > 0) {
    cardIndicator = {
      kind: 'action_required',
      label: 'Atenção necessária',
      secondaryLabel: hasActiveCostGuard
        ? 'Proteção de custo'
        : totalCount > 1
          ? `${totalCount} ocorrências`
          : null,
      tone: 'warning',
      count: totalCount,
      tooltip: hasActiveCostGuard
        ? 'Proteção contra custo inesperado ativa — clique para ver detalhes no histórico de ocorrências.'
        : `${actionRequiredCount} bloqueio${actionRequiredCount > 1 ? 's' : ''} exige${actionRequiredCount > 1 ? 'm' : ''} sua atenção — clique para ver o histórico de ocorrências.`,
    }
  } else if (autoRecoveringCount > 0) {
    cardIndicator = {
      kind: 'auto_recovering',
      label: 'Recuperação automática',
      secondaryLabel: totalCount > 1 ? `${totalCount} ocorrências` : null,
      tone: 'info',
      count: totalCount,
      tooltip: `${autoRecoveringCount} falha${autoRecoveringCount > 1 ? 's' : ''} transitória${autoRecoveringCount > 1 ? 's' : ''} em recuperação automática — clique para abrir o histórico.`,
    }
  } else if (resolvedCount > 0) {
    cardIndicator = {
      kind: 'resolved_history',
      label: `${resolvedCount} ${resolvedCount === 1 ? 'ocorrência' : 'ocorrências'}`,
      secondaryLabel: 'Resolvida' + (resolvedCount > 1 ? 's' : ''),
      tone: 'neutral',
      count: totalCount,
      tooltip: `${resolvedCount} ocorrência${resolvedCount > 1 ? 's' : ''} anterior${resolvedCount > 1 ? 'es' : ''} já resolvida${resolvedCount > 1 ? 's' : ''} — clique para consultar o histórico.`,
    }
  }

  return {
    items,
    totalCount,
    actionRequiredCount,
    autoRecoveringCount,
    resolvedCount,
    hasActiveCostGuard,
    hasRealBlocker,
    cardIndicator,
  }
}

export const CONCEPT_LOCKED_DURING_BIBLE_MESSAGE =
  'A Bíblia Visual está sendo gerada com base no conceito selecionado. Para trocar a proposta, primeiro cancele ou conclua esta etapa.'

export const CONCEPT_SWITCH_CONFIRMATION_MESSAGE =
  'Trocar o conceito agora pode invalidar a Bíblia Visual, referências visuais, storyboard e prompts já gerados. Deseja continuar?'

export function resolveEffectiveConceptLock(
  snapshot: AiStudioIpcWorkspaceSnapshot,
  localArtDirectionRunning = false,
): AiStudioConceptLockState {
  const activeConcept =
    snapshot.concepts.find((c) => c.id === snapshot.run.approvedConceptId) ??
    snapshot.concepts.find((c) => c.status === 'approved') ??
    null
  const backendLock = snapshot.conceptLock

  // Trava imediata no clique antes mesmo da primeira volta do IPC
  if (localArtDirectionRunning && backendLock?.mode !== 'locked_in_progress') {
    return {
      mode: 'locked_in_progress',
      locked: true,
      canSwitchNow: false,
      requiresConfirmationToSwitch: false,
      activeConceptId: backendLock?.activeConceptId ?? activeConcept?.id ?? snapshot.run.approvedConceptId ?? null,
      activeConceptTitle: backendLock?.activeConceptTitle ?? activeConcept?.title ?? null,
      lockingStage: 'art_direction',
      statusLabel: 'Conceito travado durante a geração da Bíblia Visual',
      reasonMessage: CONCEPT_LOCKED_DURING_BIBLE_MESSAGE,
      dependents: backendLock?.dependents ?? {
        hasVisualBible: Boolean(snapshot.visualBible),
        visualBibleVersion: snapshot.visualBible?.version ?? null,
        referencesCount: 0,
        generatedReferencesCount: 0,
        scenesCount: snapshot.storyboardScenes.length,
        promptsCount: snapshot.storyboardScenes.filter((s) => Boolean(s.flowPrompt?.trim())).length,
        sceneAssetsCount: snapshot.sceneAssets.length,
        hasEditorProject: Boolean(snapshot.editorProject),
      },
    }
  }

  if (backendLock) return backendLock

  const activeArt = findActiveOperation(snapshot, 'art_direction')
  const graphNodes = Object.values(snapshot.dependencyGraph?.graph.nodes ?? {})
  const generatableRefs = graphNodes.filter(
    (n) =>
      n.nodeKind !== 'permanent_singer_identity' &&
      n.nodeKind !== 'permanent_band_identity' &&
      n.status !== 'permanent_registered',
  )
  const dependents = {
    hasVisualBible: Boolean(snapshot.visualBible),
    visualBibleVersion: snapshot.visualBible?.version ?? null,
    referencesCount: generatableRefs.length,
    generatedReferencesCount: generatableRefs.filter((n) => Boolean(n.currentLocalPath)).length,
    scenesCount: snapshot.storyboardScenes.length,
    promptsCount: snapshot.storyboardScenes.filter((s) =>
      Boolean(s.flowPrompt?.trim() || s.ltxPrompt?.trim() || s.veoPrompt?.trim()),
    ).length,
    sceneAssetsCount: snapshot.sceneAssets.length,
    hasEditorProject: Boolean(snapshot.editorProject),
  }

  if (activeArt) {
    return {
      mode: 'locked_in_progress',
      locked: true,
      canSwitchNow: false,
      requiresConfirmationToSwitch: false,
      activeConceptId: activeConcept?.id ?? snapshot.run.approvedConceptId ?? null,
      activeConceptTitle: activeConcept?.title ?? null,
      lockingStage: activeArt.stage || 'art_direction',
      statusLabel: 'Conceito travado durante a geração da Bíblia Visual',
      reasonMessage: CONCEPT_LOCKED_DURING_BIBLE_MESSAGE,
      dependents,
    }
  }

  const hasDependents =
    dependents.hasVisualBible ||
    dependents.referencesCount > 0 ||
    dependents.scenesCount > 0 ||
    dependents.sceneAssetsCount > 0 ||
    dependents.hasEditorProject

  if ((activeConcept || snapshot.run.approvedConceptId) && hasDependents) {
    return {
      mode: 'locked_with_dependents',
      locked: true,
      canSwitchNow: true,
      requiresConfirmationToSwitch: true,
      activeConceptId: activeConcept?.id ?? snapshot.run.approvedConceptId ?? null,
      activeConceptTitle: activeConcept?.title ?? null,
      lockingStage: dependents.scenesCount > 0 ? 'storyboard' : dependents.referencesCount > 0 ? 'references' : 'art_direction',
      statusLabel:
        dependents.scenesCount > 0 || dependents.generatedReferencesCount > 0
          ? 'Conceito travado · produção derivada ativa'
          : 'Conceito travado após geração da Bíblia Visual',
      reasonMessage: CONCEPT_SWITCH_CONFIRMATION_MESSAGE,
      dependents,
    }
  }

  return {
    mode: 'unlocked',
    locked: false,
    canSwitchNow: true,
    requiresConfirmationToSwitch: false,
    activeConceptId: activeConcept?.id ?? snapshot.run.approvedConceptId ?? null,
    activeConceptTitle: activeConcept?.title ?? null,
    lockingStage: 'concept_review',
    statusLabel: activeConcept ? 'Conceito selecionado' : 'Aguardando seleção de conceito',
    reasonMessage: '',
    dependents,
  }
}

export function findActiveOperation(
  snapshot: Pick<AiStudioIpcWorkspaceSnapshot, 'activeOperations'>,
  kind: AiStudioOperationKind,
): AiStudioActiveOperationRecord | null {
  return (
    snapshot.activeOperations?.find((op) => op.kind === kind && op.status === 'running') ?? null
  )
}

export function getRecentOperationStatus(
  snapshot: Pick<AiStudioIpcWorkspaceSnapshot, 'recentOperationStatuses'>,
  kind: AiStudioOperationKind,
): AiStudioActiveOperationRecord | null {
  return snapshot.recentOperationStatuses?.[kind] ?? null
}

export function isHubRunFinalized(summary: AiStudioIpcRunSummary): boolean {
  return summary.run.productionState === 'exported'
}

export function classifyHubRunBucket(
  summary: AiStudioIpcRunSummary,
): Exclude<HubStatusBucket, 'all'> {
  const st = summary.run.productionState
  if (st === 'exported') return 'completed'
  if (st === 'failed' || resolveHubRunOccurrences(summary).hasRealBlocker) return 'error'
  if ((summary.activeOperations?.length ?? 0) > 0) return 'in_progress'
  if (st === 'paused') return 'paused'
  if (
    st === 'analyzing' ||
    st === 'planning' ||
    st === 'generating' ||
    st === 'editing' ||
    summary.activeJobsCount > 0
  ) {
    return 'in_progress'
  }
  if (
    st === 'concept_review' ||
    st === 'reference_review' ||
    st === 'quality_review' ||
    st === 'ready_for_review'
  ) {
    return 'needs_review'
  }
  return 'queued'
}

export function estimateHubRunProgress(summary: AiStudioIpcRunSummary): number {
  const st = summary.run.productionState
  if (st === 'exported') return 100
  if (st === 'ready_for_review') return 92
  if (st === 'editing') return 84
  if (st === 'quality_review') return 75
  if (st === 'generating') {
    if (summary.scenesCount > 0) {
      const targetAssets = summary.scenesCount * 2
      const mediaRatio = Math.min(1, summary.assetsCount / Math.max(1, targetAssets))
      return Math.round(45 + mediaRatio * 35)
    }
    return 52
  }
  if (st === 'reference_review') return 42
  if (st === 'planning') return 32
  if (st === 'concept_review') return 22
  if (st === 'analyzing') return 12
  if (st === 'draft') return summary.trackDurationSec ? 8 : 4
  return 0
}

export interface LiveActivitySummary {
  headline: string
  detail: string
  isActive: boolean
  tone: StudioTone
  nextActionLabel: string
  targetModule: StudioModuleId
}

function pausedLiveActivity(): LiveActivitySummary {
  return {
    headline: 'Produção pausada pelo usuário.',
    detail: 'Os arquivos e o progresso foram preservados. Você pode retomar a qualquer momento.',
    isActive: false,
    tone: 'warning',
    nextActionLabel: 'Abrir central de produção',
    targetModule: 'production',
  }
}

export function translateLiveActivity(snapshot: AiStudioIpcWorkspaceSnapshot): LiveActivitySummary {
  const batch = snapshot.referenceBatch
  const nodes = Object.values(snapshot.dependencyGraph?.graph.nodes ?? {})
  const generatableRefs = nodes.filter((n) => isRequiredInitialReferenceNode(n))
  const approvedRefs = generatableRefs.filter((n) => n.status === 'approved').length

  // 0. Operações de estágio persistentes no backend (Bíblia Visual, Conceitos, Análise Musical, Edição, Exportação)
  const activeArtOp = findActiveOperation(snapshot, 'art_direction')
  if (activeArtOp) {
    return {
      headline: activeArtOp.stageLabel || 'Gerando Bíblia Visual e mapa de referências...',
      detail: 'Processamento em andamento no backend — você pode navegar por outras produções sem interromper.',
      isActive: true,
      tone: 'active',
      nextActionLabel: 'Acompanhar Direção Criativa',
      targetModule: 'direction',
    }
  }
  const activeConceptsOp = findActiveOperation(snapshot, 'creative_concepts')
  if (activeConceptsOp) {
    const isConfirmedStillProcessing =
      activeConceptsOp.stage === 'ai_still_processing' ||
      activeConceptsOp.stage === 'recovering_concepts' ||
      activeConceptsOp.stage === 'retrying_concepts'
    return {
      headline: activeConceptsOp.stageLabel || 'Gerando propostas de conceito criativo...',
      detail: isConfirmedStillProcessing
        ? 'A IA continua processando esta etapa com a análise musical preservada. O pipeline seguirá automaticamente ao concluir.'
        : 'Processamento em andamento no backend — você pode navegar por outras produções sem interromper.',
      isActive: true,
      tone: 'active',
      nextActionLabel: 'Acompanhar Direção Criativa',
      targetModule: 'direction',
    }
  }
  const activeMusicOp = findActiveOperation(snapshot, 'music_analysis')
  if (activeMusicOp) {
    return {
      headline: activeMusicOp.stageLabel || 'Analisando áudio master e alinhando letra...',
      detail:
        activeMusicOp.percent != null
          ? `${activeMusicOp.percent}% concluído · continua em segundo plano ao trocar de tela.`
          : 'Processamento em andamento no backend — você pode navegar livremente pelo Atlas.',
      isActive: true,
      tone: 'active',
      nextActionLabel: 'Acompanhar Análise Musical',
      targetModule: 'music',
    }
  }
  const activeExportOp = findActiveOperation(snapshot, 'export')
  if (activeExportOp) {
    return {
      headline: activeExportOp.stageLabel || 'Renderizando vídeo da produção...',
      detail: 'Exportação em andamento no backend — continua normalmente mesmo se você trocar de tela.',
      isActive: true,
      tone: 'active',
      nextActionLabel: 'Acompanhar Exportação',
      targetModule: 'export',
    }
  }
  const activeEditOp = findActiveOperation(snapshot, 'editing')
  if (activeEditOp) {
    return {
      headline: activeEditOp.stageLabel || 'Montando timeline sincronizada no editor nativo...',
      detail: 'Processamento em andamento no backend.',
      isActive: true,
      tone: 'active',
      nextActionLabel: 'Acompanhar Edição',
      targetModule: 'editing',
    }
  }

  // Pausa do usuário vence lotes e itens remanescentes (Visual Renaissance H3: antes a tela dizia "Pausada" e
  // "Atividade em andamento · Gerando referência B05 · 45 %" ao mesmo tempo). Operações de estágio acima seguem valendo.
  if (snapshot.run.productionState === 'paused') return pausedLiveActivity()

  // 1. Active Storyboard planning
  if (snapshot.storyboardPlanning?.active) {
    const sp = snapshot.storyboardPlanning
    const stageMap: Record<string, string> = {
      waiting_references: 'Aguardando referências visuais mínimas para iniciar o storyboard.',
      organizing_references: 'Organizando referências aprovadas para o planejamento cinematográfico.',
      storyboard_musical_analysis: 'Analisando estrutura musical e janelas ideais de sincronização.',
      dividing_scenes: 'Dividindo a música em cenas com cobertura temporal.',
      storyboard_editorial_architecture: 'Classificando cenas vocais, instrumentais e narrativas.',
      building_coverage: 'Montando cobertura completa da música sem lacunas.',
      storyboard_prompts: 'Gerando prompts sincronizados com as referências visuais.',
      storyboard_validation: 'Validando continuidade e consistência do storyboard.',
      finalizing_storyboard: 'Finalizando storyboard e salvando cenas da produção.',
    }
    const detailParts: string[] = []
    if (sp.hasReliablePercent && typeof sp.realPercent === 'number' && Number.isFinite(sp.realPercent)) {
      detailParts.push(`${Math.max(0, Math.min(100, Math.round(sp.realPercent)))}% concluído`)
    }
    if ((sp.totalScenesCount ?? 0) > 0) {
      detailParts.push(`${sp.plannedScenesCount ?? 0} de ${sp.totalScenesCount} cenas planejadas`)
    }
    if ((sp.totalPromptsCount ?? 0) > 0 && sp.stage === 'storyboard_prompts') {
      detailParts.push(`${sp.generatedPromptsCount ?? 0} de ${sp.totalPromptsCount} prompts gerados`)
    }
    return {
      headline: stageMap[sp.stage] ?? 'Planejando o storyboard cinematográfico da música.',
      detail:
        detailParts.length > 0
          ? `${detailParts.join(' · ')}.`
          : sp.stageLabel || 'Processando etapa atual do storyboard.',
      isActive: true,
      tone: 'active',
      nextActionLabel: 'Acompanhar storyboard',
      targetModule: 'storyboard',
    }
  }

  // 2. Active Reference Batch
  if (batch && batch.status === 'running') {
    const currentNode = batch.currentRefId ? snapshot.dependencyGraph?.graph.nodes[batch.currentRefId] : null
    const refTitle = currentNode?.label || batch.currentRefId || 'referência visual'
    const phaseText =
      batch.currentPhase === 'downloading'
        ? `Baixando a referência "${refTitle}" do Google Flow para o Atlas.`
        : batch.currentPhase === 'saved_in_atlas'
          ? `"${refTitle}" salva no Atlas — exibida na interface e encaminhada para avaliação de qualidade.`
          : batch.currentPhase === 'qc_reviewing'
            ? `Avaliando qualidade visual e continuidade de "${refTitle}" em paralelo.`
            : batch.currentPhase === 'retrying_after_rejection'
              ? `Ajustando o prompt e regerando "${refTitle}" após revisão de qualidade.`
              : `Gerando a referência visual "${refTitle}" no Google Flow.`
    const nextHint = batch.nextRefLabel ? `Próxima na fila: ${batch.nextRefLabel}.` : 'Seguindo a ordem de dependências.'
    return {
      headline: phaseText,
      detail: `${batch.approvedCount} de ${batch.totalTargets} referências aprovadas. ${nextHint}`,
      isActive: true,
      tone: 'active',
      nextActionLabel: 'Ver referências',
      targetModule: 'references',
    }
  }

  // 2b. Active Scene Frame / B-roll Unified Multi-Queue Batch
  const frameBatch = snapshot.sceneFrameBatch
  if (frameBatch && frameBatch.status === 'running') {
    const q = frameBatch.queues
    const activeLanes: string[] = []
    if (q) {
      if (q.images.status === 'active') activeLanes.push(q.images.detailLabel)
      if (q.qc.status === 'active') activeLanes.push(q.qc.detailLabel)
      if (q.brollVideos.status === 'active' || q.brollVideos.status === 'waiting_provider') {
        activeLanes.push(q.brollVideos.detailLabel)
      }
      if (q.downloads.status === 'active') activeLanes.push(q.downloads.detailLabel)
    }

    const sceneLabel = frameBatch.currentSceneId || 'cena do storyboard'
    const phaseText =
      activeLanes.length > 0
        ? activeLanes.slice(0, 2).join(' · ')
        : frameBatch.currentPhase === 'watchdog_reconciling'
          ? 'Watchdog reconciliando jobs remotos no Google Flow sem duplicação.'
          : frameBatch.currentPhase === 'downloading_broll_video'
            ? `Baixando e validando vídeo B-roll da cena ${sceneLabel}.`
            : frameBatch.currentPhase === 'downloading_frame'
              ? `Baixando e validando frame da cena ${sceneLabel}.`
              : frameBatch.currentPhase === 'generating_broll_video'
                ? `Aguardando vídeo B-roll da cena ${sceneLabel} no Veo/Google Flow.`
                : frameBatch.currentPhase === 'ready_for_broll_video'
                  ? `Frame da cena ${sceneLabel} aprovado — liberado para vídeo B-roll.`
                  : frameBatch.currentPhase === 'broll_video_completed'
                    ? `Vídeo B-roll da cena ${sceneLabel} concluído.`
                    : frameBatch.currentPhase === 'broll_video_paused'
                      ? `Vídeo B-roll da cena ${sceneLabel} pausado aguardando intervenção — demais filas continuam.`
                      : frameBatch.currentPhase === 'evaluating_existing'
                        ? `QC avaliando o frame existente da cena ${sceneLabel}.`
                        : frameBatch.currentPhase === 'qc_reviewing'
                          ? `QC verificando identidade e continuidade visual da cena ${sceneLabel}.`
                          : frameBatch.currentPhase === 'retrying_after_rejection'
                            ? `Corrigindo prompt e regenerando o frame da cena ${sceneLabel} após revisão de qualidade.`
                            : `Gerando o frame inicial da cena ${sceneLabel} no Google Flow.`
    const brollTotal = frameBatch.brollTotalScenes ?? 0
    const brollVidsDone = frameBatch.brollVideosCompletedCount ?? 0
    const brollSummary =
      brollTotal > 0 && frameBatch.autoChainBrollVideos !== false
        ? ` · ${brollVidsDone}/${brollTotal} vídeos B-roll concluídos`
        : ''
    const ltxSummary =
      (frameBatch.ltxTotalPerformanceScenes ?? 0) > 0
        ? ` · ${frameBatch.ltxReadyScenesCount ?? 0}/${frameBatch.ltxTotalPerformanceScenes} LTX-2.3 prontas`
        : ''
    const nextHint = frameBatch.nextSceneId
      ? `Próxima cena: ${frameBatch.nextSceneId}.`
      : 'Acompanhando filas independentes.'
    return {
      headline: phaseText,
      detail: `${frameBatch.approvedCount} de ${frameBatch.totalTargets} frames aprovados${brollSummary}${ltxSummary}. ${nextHint}`,
      isActive: true,
      tone: 'active',
      nextActionLabel: 'Acompanhar Storyboard',
      targetModule: 'storyboard',
    }
  }

  // 3. Active Async Jobs (Frames / LTX / Veo)
  const activeJob = snapshot.asyncJobs.find((j) => isJobActiveStatus(j.status))
  if (activeJob) {
    const scene =
      activeJob.sceneNumber != null
        ? snapshot.storyboardScenes.find((s) => s.sceneNumber === activeJob.sceneNumber)
        : null
    const sceneCode =
      (scene?.attributes?.sceneId as string | undefined) ||
      (activeJob.sceneNumber != null ? `Cena ${String(activeJob.sceneNumber).padStart(2, '0')}` : null)

    const isLipsyncJob = activeJob.toolName.includes('lipsync') || activeJob.toolName.includes('comfy')
    const isVideoJob = activeJob.toolName.includes('video') || activeJob.toolName.includes('broll')
    const isReferenceNode = Boolean(
      activeJob.targetRefId &&
        !isLipsyncJob &&
        !isVideoJob &&
        (activeJob.sceneNumber == null || Boolean(snapshot.dependencyGraph?.graph.nodes[activeJob.targetRefId])),
    )

    if (isLipsyncJob) {
      const cat = scene ? resolveStoryboardSceneCategory(scene) : 'VOCAL_PERFORMANCE'
      const perfLabel = sceneCode || activeJob.targetRefId
      return {
        headline: perfLabel
          ? cat === 'INSTRUMENTAL_PERFORMANCE'
            ? `Renderizando a performance instrumental da cena ${perfLabel} no ComfyUI.`
            : `Renderizando a performance vocal da cena ${perfLabel} no ComfyUI.`
          : 'Renderizando performance musical no ComfyUI LTX-2.3.',
        detail: `${translateJobStatus(activeJob.status).label} · ${activeJob.progressPercent}%`,
        isActive: true,
        tone: 'active',
        nextActionLabel: 'Acompanhar produção',
        targetModule: 'production',
      }
    }
    if (isVideoJob) {
      const vidLabel = sceneCode || activeJob.targetRefId
      return {
        headline: vidLabel
          ? `Gerando o vídeo B-roll da cena ${vidLabel} no Google Flow.`
          : 'Gerando vídeo B-roll narrativo no Google Flow.',
        detail: `${translateJobStatus(activeJob.status).label} · ${activeJob.progressPercent}%`,
        isActive: true,
        tone: 'active',
        nextActionLabel: 'Acompanhar produção',
        targetModule: 'production',
      }
    }
    if (isReferenceNode && activeJob.targetRefId) {
      const node = snapshot.dependencyGraph?.graph.nodes[activeJob.targetRefId]
      return {
        headline: `Gerando a referência visual "${node?.label || activeJob.targetRefId}".`,
        detail: `${translateJobStatus(activeJob.status).label} · ${activeJob.progressPercent}%`,
        isActive: true,
        tone: 'active',
        nextActionLabel: 'Abrir referências',
        targetModule: 'references',
      }
    }
    if (activeJob.toolName.includes('frame') || activeJob.toolName === 'flow_generate_image') {
      const frameLabel = sceneCode || activeJob.targetRefId
      return {
        headline: frameLabel
          ? `Gerando o frame inicial da cena ${frameLabel}.`
          : 'Gerando frame inicial de cena no Google Flow.',
        detail: `${translateJobStatus(activeJob.status).label} · ${activeJob.progressPercent}%`,
        isActive: true,
        tone: 'active',
        nextActionLabel: 'Acompanhar produção',
        targetModule: 'production',
      }
    }
  }

  // 4. Error states (a pausa do usuário é tratada antes dos lotes — Visual Renaissance H3)
  if (snapshot.run.productionState === 'failed' || snapshot.run.errorMessage) {
    const cleanErr = snapshot.run.errorMessage
      ? snapshot.run.errorMessage.replace(/^\[[A-Z0-9_]+\]\s*/i, '').trim()
      : ''
    return {
      headline: 'A produção encontrou um impedimento e aguarda sua verificação.',
      detail: cleanErr || 'Revise os avisos na central de produção para continuar.',
      isActive: false,
      tone: 'danger',
      nextActionLabel: 'Revisar ocorrência',
      targetModule: 'production',
    }
  }

  // 5. Intelligent next-step recommendations
  if (!snapshot.track || snapshot.track.cuts.length === 0) {
    return {
      headline: 'Pronta para iniciar a análise musical do áudio master.',
      detail: 'Execute a análise para mapear cortes, estrutura rítmica e alinhamento da letra.',
      isActive: false,
      tone: 'info',
      nextActionLabel: 'Ir para Análise Musical',
      targetModule: 'music',
    }
  }

  if (snapshot.musicStructureReview?.needsConfirmation) {
    return {
      headline: 'Estrutura da música pronta para revisão.',
      detail: 'Ouça os trechos, ajuste os tipos e confirme para iniciar a direção criativa.',
      isActive: false,
      tone: 'warning',
      nextActionLabel: 'Revisar estrutura',
      targetModule: 'music',
    }
  }

  if (snapshot.concepts.length === 0 || !snapshot.run.approvedConceptId) {
    return {
      headline:
        snapshot.concepts.length === 0
          ? 'Análise musical concluída. Gere as propostas de direção criativa.'
          : `${snapshot.concepts.length} conceitos criativos aguardando sua seleção.`,
      detail: 'Escolha o conceito visual para gerar a Bíblia Visual e as referências da produção.',
      isActive: false,
      tone: 'warning',
      nextActionLabel: 'Escolher conceito',
      targetModule: 'direction',
    }
  }

  if (!snapshot.visualBible || generatableRefs.length === 0) {
    return {
      headline: 'Conceito aprovado. Gere a Bíblia Visual e o mapa de referências.',
      detail: 'A direção de arte estruturará figurinos, cenografia, perspectivas e iluminação.',
      isActive: false,
      tone: 'info',
      nextActionLabel: 'Gerar Bíblia Visual',
      targetModule: 'direction',
    }
  }

  if (approvedRefs < generatableRefs.length) {
    const pendingReview = generatableRefs.filter(
      (n) => n.status === 'generated_pending_human_review' || n.status === 'revision_required',
    ).length
    return {
      headline:
        pendingReview > 0
          ? `${pendingReview} referência${pendingReview > 1 ? 's' : ''} aguardando revisão visual.`
          : `${approvedRefs} de ${generatableRefs.length} referências visuais concluídas.`,
      detail: 'Aprove todas as referências para garantir consistência de identidade nas cenas.',
      isActive: false,
      tone: pendingReview > 0 ? 'warning' : 'info',
      nextActionLabel: 'Revisar referências',
      targetModule: 'references',
    }
  }

  if (snapshot.storyboardScenes.length === 0) {
    return {
      headline: 'Todas as referências visuais foram aprovadas. Planeje o storyboard completo.',
      detail: 'A IA dividirá a música inteira em cenas vocais, instrumentais e B-rolls com prompts prontos.',
      isActive: false,
      tone: 'info',
      nextActionLabel: 'Planejar Storyboard',
      targetModule: 'storyboard',
    }
  }

  const sceneVms = buildSceneViewModels(snapshot)
  const framesReady = sceneVms.filter((s) => Boolean(s.latestFrame)).length
  const videosReady = sceneVms.filter((s) => Boolean(s.latestVideo)).length
  const rejectedFrames = sceneVms.filter((s) => s.frameStatus === 'rejected').length

  if (rejectedFrames > 0) {
    return {
      headline: `${rejectedFrames} frame${rejectedFrames > 1 ? 's' : ''} inicial${rejectedFrames > 1 ? 'is' : ''} precisa${rejectedFrames > 1 ? 'm' : ''} de regeneração após o controle de qualidade.`,
      detail: 'Revise e regere os frames reprovados antes de iniciar a animação no LTX-2.3.',
      isActive: false,
      tone: 'warning',
      nextActionLabel: 'Revisar Storyboard',
      targetModule: 'storyboard',
    }
  }

  if (framesReady < sceneVms.length) {
    return {
      headline: `Storyboard pronto com ${sceneVms.length} cenas. ${framesReady} de ${sceneVms.length} frames iniciais gerados.`,
      detail: 'Inicie ou continue a geração dos frames iniciais no Google Flow.',
      isActive: false,
      tone: 'info',
      nextActionLabel: 'Produzir frames',
      targetModule: 'production',
    }
  }

  if (videosReady < sceneVms.length) {
    return {
      headline: `Frames prontos. ${videosReady} de ${sceneVms.length} vídeos renderizados.`,
      detail: 'Dispare as performances no ComfyUI LTX-2.3 e os B-rolls narrativos no Veo.',
      isActive: false,
      tone: 'info',
      nextActionLabel: 'Produzir vídeos',
      targetModule: 'production',
    }
  }

  if (!snapshot.editorProject) {
    return {
      headline: 'Mídias concluídas. Monte a timeline sincronizada no editor nativo.',
      detail: 'O Atlas encaixará cada cena com o offset exato de áudio para revisão final.',
      isActive: false,
      tone: 'success',
      nextActionLabel: 'Ir para Edição',
      targetModule: 'editing',
    }
  }

  const hasExport = snapshot.sceneAssets.some((a) => a.assetRole === 'preview_export')
  if (!hasExport) {
    return {
      headline: 'Timeline montada e pronta para exportação.',
      detail: 'Revise a montagem no editor ou exporte o vídeo final em MP4.',
      isActive: false,
      tone: 'success',
      nextActionLabel: 'Ir para Exportação',
      targetModule: 'export',
    }
  }

  return {
    headline: 'Produção concluída e exportada.',
    detail: 'Você pode reproduzir o arquivo exportado, ajustar cortes no editor ou iniciar uma nova música.',
    isActive: false,
    tone: 'success',
    nextActionLabel: 'Abrir Exportação',
    targetModule: 'export',
  }
}

export interface ProductionStageProgressItem {
  id: string
  label: string
  moduleId: StudioModuleId
  percent: number
  status: 'done' | 'in_progress' | 'pending' | 'warning' | 'error'
  detail: string
}

export interface ProductionProgressReport {
  overallPercent: number
  stages: ProductionStageProgressItem[]
  etaSeconds: number | null
  completedMediaCount: number
  totalPlannedMediaCount: number
  approvedRefsCount: number
  totalGeneratableRefsCount: number
  framesDoneCount: number
  videosDoneCount: number
  totalScenesCount: number
}

export function computeProductionProgress(
  snapshot: AiStudioIpcWorkspaceSnapshot,
): ProductionProgressReport {
  const hasTrack = Boolean(snapshot.track && snapshot.track.duration > 0)
  const hasAnalysis = Boolean(
    hasTrack &&
      (snapshot.track?.musicQualityReport?.passed ||
        Boolean(snapshot.track?.musicalInterpretation) ||
        (snapshot.track?.cuts.length ?? 0) > 0 ||
        (snapshot.track?.captions.length ?? 0) > 0),
  )
  const activeMusicOp = findActiveOperation(snapshot, 'music_analysis')
  const liveMusicProg = snapshot.musicAnalysisProgress ?? null
  const isMusicActivelyRunning = Boolean(
    activeMusicOp ||
      snapshot.run.productionState === 'analyzing' ||
      (liveMusicProg && liveMusicProg.stage !== 'completed' && liveMusicProg.stage !== 'failed'),
  )
  // BUG-UI-P01-01: áudio importado em rascunho (sem análise iniciada) representa 0%, jamais 40% artificial.
  const musicPercent = hasAnalysis
    ? 100
    : isMusicActivelyRunning
      ? liveMusicProg?.percent != null
        ? Math.max(1, Math.min(99, Math.round(liveMusicProg.percent)))
        : activeMusicOp?.percent != null
          ? Math.max(1, Math.min(99, Math.round(activeMusicOp.percent)))
          : 0
      : 0

  const hasApprovedConcept = Boolean(snapshot.run.approvedConceptId)
  const hasVisualBible = Boolean(snapshot.visualBible)
  const directionPercent =
    hasApprovedConcept && hasVisualBible
      ? 100
      : hasApprovedConcept
        ? 65
        : snapshot.concepts.length > 0
          ? 35
          : 0

  const nodes = Object.values(snapshot.dependencyGraph?.graph.nodes ?? {})
  const generatableRefs = nodes.filter((n) => isRequiredInitialReferenceNode(n))
  const approvedRefsCount = generatableRefs.filter((n) => n.status === 'approved').length
  const totalGeneratableRefsCount = generatableRefs.length
  const refsPercent =
    totalGeneratableRefsCount > 0
      ? Math.round((approvedRefsCount / totalGeneratableRefsCount) * 100)
      : 0

  const sceneVms = buildSceneViewModels(snapshot)
  const totalScenesCount = sceneVms.length
  const storyboardPercent =
    totalScenesCount > 0
      ? 100
      : snapshot.storyboardPlanning?.active
        ? snapshot.storyboardPlanning.progressPercent
        : 0

  const framesApprovedCount = sceneVms.filter((s) => s.frameStatus === 'approved').length
  const framesProducedCount = sceneVms.filter((s) => Boolean(s.latestFrame)).length
  const framesDoneCount = framesApprovedCount
  const framesPercent =
    totalScenesCount > 0 ? Math.round((framesApprovedCount / totalScenesCount) * 100) : 0

  const vocalScenes = sceneVms.filter((s) => s.category === 'VOCAL_PERFORMANCE')
  const vocalVideosDone = vocalScenes.filter((s) => s.videoStatus === 'approved').length
  const vocalPercent =
    vocalScenes.length > 0 ? Math.round((vocalVideosDone / vocalScenes.length) * 100) : totalScenesCount > 0 ? 100 : 0

  const bandScenes = sceneVms.filter((s) => s.category === 'INSTRUMENTAL_PERFORMANCE')
  const bandVideosDone = bandScenes.filter((s) => s.videoStatus === 'approved').length
  const bandPercent =
    bandScenes.length > 0 ? Math.round((bandVideosDone / bandScenes.length) * 100) : totalScenesCount > 0 ? 100 : 0

  const brollScenes = sceneVms.filter((s) => s.category === 'NARRATIVE_BROLL')
  const brollVideosDone = brollScenes.filter((s) => s.videoStatus === 'approved').length
  const brollPercent =
    brollScenes.length > 0 ? Math.round((brollVideosDone / brollScenes.length) * 100) : totalScenesCount > 0 ? 100 : 0

  const videosProducedCount = sceneVms.filter((s) => Boolean(s.latestVideo)).length
  const videosDoneCount = vocalVideosDone + bandVideosDone + brollVideosDone

  const qcItemsTotal = totalGeneratableRefsCount + framesProducedCount + videosProducedCount
  const qcRejectedCount =
    generatableRefs.filter((n) => n.status === 'rejected' || n.status === 'revision_required').length +
    sceneVms.filter((s) => s.frameStatus === 'rejected').length +
    sceneVms.filter((s) => s.videoStatus === 'rejected').length
  const qcApprovedCount =
    approvedRefsCount +
    framesApprovedCount +
    videosDoneCount
  const qcPercent =
    qcItemsTotal > 0 ? Math.min(100, Math.round((qcApprovedCount / qcItemsTotal) * 100)) : 0

  const progressiveSummary = snapshot.editorProject?.progressiveSummary ?? null
  const uncoveredGapCount = progressiveSummary?.uncoveredGapCount ?? 0
  const provisionalEditingCount =
    (progressiveSummary?.provisionalFrameClipsCount ?? 0) +
    (progressiveSummary?.placeholderClipsCount ?? 0)
  const needsCorrectionEditingCount = progressiveSummary?.needsCorrectionCount ?? 0
  const hasEditingBlockers =
    provisionalEditingCount > 0 ||
    needsCorrectionEditingCount > 0 ||
    uncoveredGapCount > 0 ||
    (totalScenesCount > 0 && videosDoneCount < totalScenesCount)
  const editingDone = Boolean(
    snapshot.editorProject &&
      totalScenesCount > 0 &&
      !hasEditingBlockers &&
      (progressiveSummary ? progressiveSummary.readyForFinalExport : true),
  )
  let editingPercent = 0
  if (snapshot.editorProject) {
    if (editingDone) {
      editingPercent = 100
    } else {
      const denom = Math.max(progressiveSummary?.totalPlannedScenes ?? totalScenesCount, 1)
      const definitiveClips = progressiveSummary
        ? progressiveSummary.qcApprovedCount + progressiveSummary.manuallyEditedCount
        : videosDoneCount
      const baseRatio = Math.max(0, Math.min(1, definitiveClips / denom))
      const gapPenalty = uncoveredGapCount > 0 ? Math.min(15, uncoveredGapCount * 5) : 0
      editingPercent = Math.max(10, Math.min(95, Math.round(15 + baseRatio * 75) - gapPenalty))
    }
  }

  const exportAssets = snapshot.sceneAssets.filter((a) => a.assetRole === 'preview_export')
  const exportDone = exportAssets.length > 0 || snapshot.run.productionState === 'exported'
  const exportPercent = exportDone ? 100 : 0

  const batchRunning = snapshot.referenceBatch?.status === 'running'
  const frameBatchRunning = snapshot.sceneFrameBatch?.status === 'running'
  const activeFrameJob =
    frameBatchRunning ||
    snapshot.asyncJobs.some(
      (j) => isJobActiveStatus(j.status) && (j.toolName.includes('frame') || j.toolName === 'flow_generate_image'),
    )
  const activeComfyJob = snapshot.asyncJobs.some(
    (j) => isJobActiveStatus(j.status) && (j.toolName.includes('lipsync') || j.toolName.includes('comfy')),
  )
  const activeVeoJob =
    (frameBatchRunning && snapshot.sceneFrameBatch?.currentPhase === 'generating_broll_video') ||
    snapshot.asyncJobs.some(
      (j) => isJobActiveStatus(j.status) && (j.toolName.includes('video') || j.toolName.includes('broll')),
    )

  const stages: ProductionStageProgressItem[] = [
    {
      id: 'music',
      label: 'Análise musical',
      moduleId: 'music',
      percent: musicPercent,
      status:
        musicPercent >= 100
          ? 'done'
          : liveMusicProg?.stage === 'failed'
            ? 'warning'
            : isMusicActivelyRunning
              ? 'in_progress'
              : 'pending',
      detail: hasAnalysis
        ? [
            `${snapshot.track?.captions.length ?? 0} linhas`,
            `${snapshot.track?.cuts.length ?? 0} prévias`,
            snapshot.track?.musicalInterpretation
              ? `IA: ${snapshot.track.musicalInterpretation.provenance.provider}`
              : null,
          ]
            .filter(Boolean)
            .join(' · ')
        : isMusicActivelyRunning
          ? liveMusicProg?.label || activeMusicOp?.stageLabel || 'Analisando áudio'
          : hasTrack
            ? 'Áudio importado · aguardando análise'
            : 'Aguardando áudio',
    },
    {
      id: 'direction',
      label: 'Direção criativa',
      moduleId: 'direction',
      percent: directionPercent,
      status:
        directionPercent >= 100
          ? 'done'
          : snapshot.concepts.length > 0
            ? 'warning'
            : 'pending',
      detail: hasVisualBible
        ? `Bíblia v${snapshot.visualBible?.version ?? 1} pronta`
        : snapshot.concepts.length > 0
          ? `${snapshot.concepts.length} conceitos prontos`
          : 'Aguardando geração',
    },
    {
      id: 'references',
      label: 'Referências visuais',
      moduleId: 'references',
      percent: refsPercent,
      status:
        totalGeneratableRefsCount > 0 && approvedRefsCount === totalGeneratableRefsCount
          ? 'done'
          : batchRunning
            ? 'in_progress'
            : approvedRefsCount > 0
              ? 'warning'
              : 'pending',
      detail:
        totalGeneratableRefsCount > 0
          ? `${approvedRefsCount}/${totalGeneratableRefsCount} aprovadas`
          : 'Não planejadas',
    },
    {
      id: 'storyboard',
      label: 'Storyboard',
      moduleId: 'storyboard',
      percent: storyboardPercent,
      status:
        totalScenesCount > 0
          ? 'done'
          : snapshot.storyboardPlanning?.active
            ? 'in_progress'
            : 'pending',
      detail:
        totalScenesCount > 0
          ? `${totalScenesCount} cenas planejadas`
          : 'Aguardando planejamento',
    },
    {
      id: 'frames',
      label: 'Frames iniciais',
      moduleId: 'production',
      percent: framesPercent,
      status:
        totalScenesCount > 0 && framesApprovedCount === totalScenesCount
          ? 'done'
          : activeFrameJob
            ? 'in_progress'
            : framesProducedCount > 0 && framesApprovedCount < framesProducedCount
              ? 'warning'
              : 'pending',
      detail:
        totalScenesCount > 0
          ? `${framesApprovedCount}/${totalScenesCount} aprovados`
          : '—',
    },
    {
      id: 'vocal',
      label: 'Performance vocal',
      moduleId: 'production',
      percent: vocalPercent,
      status:
        vocalScenes.length > 0 && vocalVideosDone === vocalScenes.length
          ? 'done'
          : activeComfyJob
            ? 'in_progress'
            : 'pending',
      detail: vocalScenes.length > 0 ? `${vocalVideosDone}/${vocalScenes.length} cenas` : 'Nenhuma cena vocal',
    },
    {
      id: 'instrumental',
      label: 'Performance instrumental',
      moduleId: 'production',
      percent: bandPercent,
      status:
        bandScenes.length > 0 && bandVideosDone === bandScenes.length
          ? 'done'
          : activeComfyJob
            ? 'in_progress'
            : 'pending',
      detail: bandScenes.length > 0 ? `${bandVideosDone}/${bandScenes.length} cenas` : 'Nenhuma cena instrumental',
    },
    {
      id: 'broll',
      label: 'B-roll narrativo',
      moduleId: 'production',
      percent: brollPercent,
      status:
        brollScenes.length > 0 && brollVideosDone === brollScenes.length
          ? 'done'
          : activeVeoJob
            ? 'in_progress'
            : 'pending',
      detail: brollScenes.length > 0 ? `${brollVideosDone}/${brollScenes.length} cenas` : 'Nenhum B-roll',
    },
    {
      id: 'qc',
      label: 'Controle de qualidade',
      moduleId: 'production',
      percent: qcPercent,
      status:
        qcRejectedCount > 0
          ? 'warning'
          : qcItemsTotal > 0 && qcPercent >= 95
            ? 'done'
            : 'pending',
      detail:
        qcRejectedCount > 0
          ? `${qcRejectedCount} item${qcRejectedCount > 1 ? 's' : ''} reprovado${qcRejectedCount > 1 ? 's' : ''}`
          : qcItemsTotal > 0
            ? `${qcApprovedCount}/${qcItemsTotal} validados`
            : 'Aguardando mídias',
    },
    {
      id: 'editing',
      label: 'Edição',
      moduleId: 'editing',
      percent: editingPercent,
      status: editingDone
        ? 'done'
        : snapshot.run.productionState === 'editing'
          ? 'in_progress'
          : snapshot.editorProject && hasEditingBlockers
            ? 'warning'
            : snapshot.editorProject
              ? 'in_progress'
              : 'pending',
      detail: snapshot.editorProject
        ? editingDone
          ? `Timeline v${snapshot.editorProject.version} pronta (${progressiveSummary?.totalPlannedScenes ?? totalScenesCount} cenas sem lacunas)`
          : (() => {
              const parts: string[] = [
                `${progressiveSummary ? progressiveSummary.qcApprovedCount + progressiveSummary.manuallyEditedCount : videosDoneCount}/${progressiveSummary?.totalPlannedScenes ?? totalScenesCount} definitivos`,
              ]
              if (provisionalEditingCount > 0) parts.push(`${provisionalEditingCount} provisório(s)`)
              if (needsCorrectionEditingCount > 0) parts.push(`${needsCorrectionEditingCount} em correção`)
              if (uncoveredGapCount > 0) parts.push(`${uncoveredGapCount} lacuna(s)`)
              return parts.join(' · ')
            })()
        : 'Timeline não montada',
    },
    {
      id: 'export',
      label: 'Exportação',
      moduleId: 'export',
      percent: exportPercent,
      status: exportDone ? 'done' : 'pending',
      detail:
        exportAssets.length > 0
          ? `${exportAssets.length} arquivo${exportAssets.length > 1 ? 's' : ''} gerado${exportAssets.length > 1 ? 's' : ''}`
          : snapshot.run.productionState === 'exported'
            ? 'Finalizado pelo usuário'
            : 'Aguardando render final',
    },
  ]

  // Weighted progress (realistic studio weights across 11 stages = 100%)
  const weights: Record<string, number> = {
    music: 7,
    direction: 8,
    references: 16,
    storyboard: 9,
    frames: 18,
    vocal: 14,
    instrumental: 7,
    broll: 7,
    qc: 4,
    editing: 5,
    export: 5,
  }

  let weightedSum = 0
  for (const s of stages) {
    weightedSum += s.percent * (weights[s.id] ?? 0)
  }
  const overallPercent =
    snapshot.run.productionState === 'exported' ? 100 : Math.round(weightedSum / 100)

  // Não inventar estimativas de tempo restante; exibimos apenas progresso real persistido e tempo decorrido real.
  const etaSeconds: number | null = null

  const completedMediaCount = approvedRefsCount + framesDoneCount + videosDoneCount
  const totalPlannedMediaCount = totalGeneratableRefsCount + totalScenesCount * 2

  return {
    overallPercent,
    stages,
    etaSeconds,
    completedMediaCount,
    totalPlannedMediaCount,
    approvedRefsCount,
    totalGeneratableRefsCount,
    framesDoneCount,
    videosDoneCount,
    totalScenesCount,
  }
}

export interface StudioModuleAvailability {
  unlocked: boolean
  lockReason: string | null
}

/**
 * Controla o desbloqueio sequencial das abas do Clipe com IA para impedir que o usuário
 * pule etapas cuja saída da IA ainda não existe (preservando acesso sempre que já houver
 * dados ou operação ativa naquela etapa).
 */
export function getStudioModuleAvailability(
  snapshot: AiStudioIpcWorkspaceSnapshot,
  progress: ProductionProgressReport = computeProductionProgress(snapshot),
): Record<StudioModuleId, StudioModuleAvailability> {
  const musicRunning =
    (Boolean(findActiveOperation(snapshot, 'music_analysis')) &&
      snapshot.musicAnalysisProgress?.stage !== 'completed') ||
    (snapshot.run.productionState === 'analyzing' &&
      !findActiveOperation(snapshot, 'creative_concepts') &&
      snapshot.musicAnalysisProgress?.stage !== 'completed') ||
    Boolean(
      snapshot.musicAnalysisProgress &&
        snapshot.musicAnalysisProgress.stage !== 'completed' &&
        snapshot.musicAnalysisProgress.stage !== 'failed',
    )
  const musicDone = Boolean(snapshot.track && snapshot.track.cuts.length > 0 && !musicRunning)

  const directionUnlocked =
    musicDone ||
    snapshot.concepts.length > 0 ||
    Boolean(snapshot.run.approvedConceptId) ||
    Boolean(snapshot.visualBible) ||
    Boolean(findActiveOperation(snapshot, 'creative_concepts') || findActiveOperation(snapshot, 'art_direction'))

  const referencesUnlocked = Boolean(
    snapshot.visualBible ||
      snapshot.dependencyGraph ||
      snapshot.referenceBatch ||
      progress.totalGeneratableRefsCount > 0 ||
      findActiveOperation(snapshot, 'references'),
  )

  const allRequiredRefsApproved =
    progress.totalGeneratableRefsCount > 0 &&
    progress.approvedRefsCount >= progress.totalGeneratableRefsCount

  const storyboardUnlocked =
    allRequiredRefsApproved ||
    (Boolean(snapshot.visualBible) && progress.totalGeneratableRefsCount === 0) ||
    progress.totalScenesCount > 0 ||
    Boolean(
      snapshot.storyboardPlanning?.active ||
        snapshot.sceneFrameBatch ||
        findActiveOperation(snapshot, 'storyboard'),
    )

  const storyboardLockReason =
    progress.totalGeneratableRefsCount > 0 && progress.approvedRefsCount < progress.totalGeneratableRefsCount
      ? `Aprove as referências obrigatórias (${progress.approvedRefsCount}/${progress.totalGeneratableRefsCount}) antes de abrir o Storyboard.`
      : 'Conclua a Bíblia Visual e as Referências Visuais antes de abrir o Storyboard.'

  const flowKitUnlocked = Boolean(
    snapshot.visualBible ||
      snapshot.dependencyGraph ||
      progress.totalGeneratableRefsCount > 0 ||
      progress.totalScenesCount > 0 ||
      snapshot.storyboardPlanning?.active,
  )

  const productionUnlocked =
    progress.totalScenesCount > 0 ||
    snapshot.sceneAssets.length > 0 ||
    Boolean(
      snapshot.sceneFrameBatch ||
        snapshot.comfySceneBatch ||
        findActiveOperation(snapshot, 'scene_frames') ||
        findActiveOperation(snapshot, 'broll_videos') ||
        findActiveOperation(snapshot, 'comfy_performances') ||
        findActiveOperation(snapshot, 'quality_control'),
    )

  const editingUnlocked = Boolean(
    snapshot.editorProject ||
      findActiveOperation(snapshot, 'editing') ||
      progress.framesDoneCount > 0 ||
      progress.videosDoneCount > 0 ||
      snapshot.sceneAssets.some(
        (a) => a.assetRole === 'lipsync_video' || a.assetRole === 'broll_video' || a.assetRole === 'frame_image',
      ),
  )

  const exportUnlocked = Boolean(
    snapshot.editorProject ||
      findActiveOperation(snapshot, 'export') ||
      snapshot.sceneAssets.some((a) => a.assetRole === 'preview_export') ||
      snapshot.run.productionState === 'exported' ||
      snapshot.run.productionState === 'ready_for_review',
  )

  return {
    overview: { unlocked: true, lockReason: null },
    music: { unlocked: true, lockReason: null },
    direction: {
      unlocked: directionUnlocked,
      lockReason: directionUnlocked ? null : 'Aguardando conclusão da Análise Musical.',
    },
    references: {
      unlocked: referencesUnlocked,
      lockReason: referencesUnlocked
        ? null
        : 'Aprove o conceito e gere a Bíblia Visual na Direção Criativa.',
    },
    storyboard: {
      unlocked: storyboardUnlocked,
      lockReason: storyboardUnlocked ? null : storyboardLockReason,
    },
    flow_kit: {
      unlocked: flowKitUnlocked,
      lockReason: flowKitUnlocked
        ? null
        : 'Aprove o conceito e gere a Bíblia Visual na Direção Criativa.',
    },
    production: {
      unlocked: productionUnlocked,
      lockReason: productionUnlocked ? null : 'Gere o Storyboard primeiro para liberar a Produção de Mídia.',
    },
    editing: {
      unlocked: editingUnlocked,
      lockReason: editingUnlocked ? null : 'Gere as mídias das cenas antes de abrir a Edição.',
    },
    export: {
      unlocked: exportUnlocked,
      lockReason: exportUnlocked ? null : 'Monte a timeline na Edição antes de abrir a Exportação.',
    },
  }
}

export const REFERENCE_CATEGORY_LABELS: Record<ReferenceCategoryKey, string> = {
  all: 'Todas',
  official_identity: 'Identidade oficial',
  singer: 'Cantor',
  musicians: 'Músicos',
  full_band: 'Banda completa',
  wardrobe: 'Figurinos',
  instruments: 'Instrumentos',
  microphone: 'Microfone',
  scenarios: 'Cenários',
  perspectives: 'Perspectivas',
  stage_master: 'Plano geral mestre',
  narrative: 'Referências narrativas',
}

export function classifyReferenceCategory(
  node: VisualReferenceDependencyNode,
): Exclude<ReferenceCategoryKey, 'all'> {
  const idLower = node.refId.toLowerCase()
  const labelLower = node.label.toLowerCase()

  if (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity' ||
    node.roleCategory === 'permanent_identity' ||
    node.roleCategory === 'permanent_band_sheet'
  ) {
    return 'official_identity'
  }
  if (node.roleCategory === 'microphone' || idLower.includes('microfone') || labelLower.includes('microfone')) {
    return 'microphone'
  }
  if (
    idLower.includes('instrument') ||
    labelLower.includes('guitarra') ||
    labelLower.includes('violão') ||
    labelLower.includes('bateria') ||
    labelLower.includes('baixo') ||
    labelLower.includes('teclado') ||
    labelLower.includes('instrumento')
  ) {
    if (node.nodeKind === 'vehicle_or_prop' || idLower.includes('instrument')) {
      return 'instruments'
    }
  }
  if (
    node.nodeKind === 'stage_master_composition' ||
    node.roleCategory === 'stage_wide_shot' ||
    idLower.includes('plano-geral') ||
    labelLower.includes('plano geral')
  ) {
    return 'stage_master'
  }
  if (node.nodeKind === 'band_ensemble' || node.roleCategory === 'band_ensemble') {
    return 'full_band'
  }
  if (node.nodeKind === 'complementary_architecture' || node.roleCategory === 'scenario_perspective') {
    return 'perspectives'
  }
  if (node.nodeKind === 'primary_architecture' || node.roleCategory === 'scenario_primary') {
    return 'scenarios'
  }
  if (node.nodeKind === 'singer_character_sheet' || node.roleCategory === 'singer_sheet') {
    return 'singer'
  }
  if (node.nodeKind === 'singer_wardrobe' || node.roleCategory === 'singer_look') {
    return 'wardrobe'
  }
  if (node.nodeKind === 'musician_wardrobe' || node.roleCategory === 'band_member_look') {
    return 'musicians'
  }
  if (
    node.nodeKind === 'narrative_character_identity' ||
    node.nodeKind === 'narrative_character_wardrobe' ||
    node.nodeKind === 'vehicle_or_prop'
  ) {
    return 'narrative'
  }
  return 'scenarios'
}

export function translateFlowMediaPipelineStage(
  stage: FlowMediaPipelineStage,
): { label: string; tone: StudioTone; pulsing: boolean } {
  switch (stage) {
    case 'waiting_dependencies':
      return { label: 'Aguardando dependências', tone: 'neutral', pulsing: false }
    case 'creating_flow_project':
      return { label: 'Criando projeto no Flow', tone: 'info', pulsing: true }
    case 'preparing_request':
      return { label: 'Preparando solicitação', tone: 'info', pulsing: true }
    case 'submitting_to_flow':
      return { label: 'Enviando ao Flow', tone: 'info', pulsing: true }
    case 'accepted_by_flow':
      return { label: 'Solicitação aceita pelo Flow', tone: 'info', pulsing: false }
    case 'generating_in_flow':
      return { label: 'Gerando no Flow', tone: 'active', pulsing: true }
    case 'awaiting_result':
      return { label: 'Aguardando resultado', tone: 'active', pulsing: true }
    case 'completed_in_flow':
      return { label: 'Concluída no Flow', tone: 'info', pulsing: true }
    case 'downloading':
      return { label: 'Baixando', tone: 'active', pulsing: true }
    case 'saved_in_atlas':
      return { label: 'Salva no Atlas', tone: 'info', pulsing: false }
    case 'evaluating_quality':
      return { label: 'Avaliando qualidade', tone: 'active', pulsing: true }
    case 'recovering_connection':
      return { label: 'Recuperando conexão', tone: 'warning', pulsing: true }
    case 'reconciling':
      return { label: 'Reconciliando no Flow', tone: 'warning', pulsing: true }
    case 'approved':
      return { label: 'Aprovada', tone: 'success', pulsing: false }
    case 'rejected':
      return { label: 'Reprovada', tone: 'danger', pulsing: false }
    case 'paused':
      return { label: 'Pausada', tone: 'warning', pulsing: false }
    case 'cancelled':
      return { label: 'Cancelado pelo usuário', tone: 'neutral', pulsing: false }
    case 'needs_intervention':
      return { label: 'Intervenção realmente necessária', tone: 'danger', pulsing: false }
    case 'failed':
      return { label: 'Falhou', tone: 'danger', pulsing: false }
    case 'queued':
    default:
      return { label: 'Na fila', tone: 'neutral', pulsing: false }
  }
}

export function translateReferenceStatus(
  node: VisualReferenceDependencyNode,
  batchItem?: ReferenceBatchItemState | null,
  activeAsyncJob?: AiStudioIpcAsyncJob | null,
): { label: string; tone: StudioTone; pulsing?: boolean } {
  if (node.status === 'permanent_registered') {
    return { label: 'Identidade oficial', tone: 'info', pulsing: false }
  }

  // Se o job assíncrono ativo comprova que o pedido ainda NÃO está gerando no Flow
  // (ex.: `provider_stage:queued`, `accepted_by_flow`, `creating_flow_project`, `recovering_connection`),
  // prevalece a verdade operacional real — nunca exibir "Gerando no Flow" fictício!
  const jobMappedStage =
    activeAsyncJob && isJobActiveStatus(activeAsyncJob.status)
      ? mapCheckpointToFlowPipelineStage(activeAsyncJob.lastCheckpoint, activeAsyncJob.status)
      : null
  if (
    jobMappedStage &&
    (jobMappedStage === 'creating_flow_project' ||
      jobMappedStage === 'preparing_request' ||
      jobMappedStage === 'submitting_to_flow' ||
      jobMappedStage === 'accepted_by_flow' ||
      jobMappedStage === 'recovering_connection' ||
      jobMappedStage === 'reconciling' ||
      jobMappedStage === 'downloading' ||
      jobMappedStage === 'completed_in_flow' ||
      jobMappedStage === 'saved_in_atlas')
  ) {
    return translateFlowMediaPipelineStage(jobMappedStage)
  }

  if (batchItem?.status === 'cancelled') {
    return { label: 'Cancelado pelo usuário', tone: 'neutral', pulsing: false }
  }

  if (batchItem?.pipelineStage) {
    const liveStage = batchItem.pipelineStage
    if (
      liveStage === 'waiting_dependencies' ||
      liveStage === 'creating_flow_project' ||
      liveStage === 'preparing_request' ||
      liveStage === 'submitting_to_flow' ||
      liveStage === 'accepted_by_flow' ||
      liveStage === 'generating_in_flow' ||
      liveStage === 'awaiting_result' ||
      liveStage === 'completed_in_flow' ||
      liveStage === 'downloading' ||
      liveStage === 'saved_in_atlas' ||
      liveStage === 'evaluating_quality' ||
      liveStage === 'recovering_connection' ||
      liveStage === 'reconciling' ||
      liveStage === 'needs_intervention'
    ) {
      return translateFlowMediaPipelineStage(liveStage)
    }
  }

  if (batchItem) {
    if (batchItem.status === 'qc_reviewing') {
      return { label: 'Avaliando qualidade', tone: 'active', pulsing: true }
    }
    if (batchItem.status === 'generating') {
      if (activeAsyncJob && !hasConfirmedRemoteFlowProcessing(activeAsyncJob, batchItem.pipelineStage)) {
        return activeAsyncJob.providerJobId
          ? { label: 'Solicitação aceita pelo Flow', tone: 'info', pulsing: false }
          : { label: 'Preparando solicitação', tone: 'info', pulsing: true }
      }
      return { label: 'Gerando no Flow', tone: 'active', pulsing: true }
    }
    if (batchItem.pendingReconcileRequestId) {
      return { label: 'Reconciliando no Flow', tone: 'warning', pulsing: true }
    }
  }

  if (activeAsyncJob && isJobActiveStatus(activeAsyncJob.status)) {
    if (activeAsyncJob.status === 'downloading') {
      return { label: 'Baixando', tone: 'active', pulsing: true }
    }
    if (activeAsyncJob.status === 'reconciling') {
      return { label: 'Reconciliando no Flow', tone: 'warning', pulsing: true }
    }
    if (activeAsyncJob.status === 'running' || activeAsyncJob.status === 'awaiting_provider') {
      if (!hasConfirmedRemoteFlowProcessing(activeAsyncJob, batchItem?.pipelineStage)) {
        return activeAsyncJob.providerJobId
          ? { label: 'Solicitação aceita pelo Flow', tone: 'info', pulsing: false }
          : { label: 'Preparando solicitação', tone: 'info', pulsing: true }
      }
      return { label: 'Gerando no Flow', tone: 'active', pulsing: true }
    }
  }

  switch (node.status) {
    case 'approved':
      return {
        label: node.approvalSource === 'autonomous_ai_qc' ? 'Aprovada (QC IA)' : 'Aprovada',
        tone: 'success',
        pulsing: false,
      }
    case 'generated_pending_human_review':
      return { label: 'Aguardando revisão', tone: 'warning', pulsing: false }
    case 'revision_required':
      return { label: 'Revisão solicitada', tone: 'warning', pulsing: false }
    case 'rejected':
      return { label: 'Rejeitada', tone: 'danger', pulsing: false }
    case 'planned':
    default:
      return { label: 'Planejada', tone: 'neutral', pulsing: false }
  }
}

export type CardGenerationStageLabel =
  | 'Na fila'
  | 'Aguardando dependências'
  | 'Aguardando vaga na fila'
  | 'Criando projeto no Flow'
  | 'Preparando'
  | 'Preparando solicitação'
  | 'Enviando ao Flow'
  | 'Solicitação aceita pelo Flow'
  | 'Gerando no Flow'
  | 'Aguardando resultado'
  | 'Gerando no ComfyUI'
  | 'Importando para o Atlas'
  | 'Baixando'
  | 'Avaliando qualidade'
  | 'Recuperando conexão'
  | 'Tentando novamente'

export interface CardGenerationProgressState {
  active: true
  label: CardGenerationStageLabel
  sublabel?: string | null
  tone: StudioTone
  /** Porcentagem numérica SOMENTE quando houver progresso real verificável (0–100); caso contrário null (indeterminada). */
  percent: number | null
  mediaKind: 'image' | 'video'
}

/**
 * Resolve o estado real para a barra de progresso central de um card de Referência Visual.
 * Retorna `null` quando a referência está ociosa/concluída (sem geração ou QC em andamento).
 * Nunca inventa porcentagem: Google Flow / QC não fornecem % real, portanto `percent` permanece `null` (indeterminada).
 */
export function resolveReferenceCardProgress(
  node: VisualReferenceDependencyNode,
  batch?: ReferenceBatchRecord | null,
  activeAsyncJob?: AiStudioIpcAsyncJob | null,
): CardGenerationProgressState | null {
  if (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity' ||
    node.status === 'permanent_registered'
  ) {
    return null
  }

  const batchRunning = batch?.status === 'running'
  const item = batch?.items?.[node.refId] ?? null
  const jobActive = Boolean(activeAsyncJob && isJobActiveStatus(activeAsyncJob.status))

  // Se já está salva e aguardando revisão humana (modo guiado) ou já finalizada sem job ativo -> não cobrir a imagem!
  if (!jobActive && (!item || !batchRunning)) {
    if (
      item &&
      (item.pipelineStage === 'downloading' ||
        item.pipelineStage === 'evaluating_quality' ||
        item.status === 'qc_reviewing')
    ) {
      // Mesmo durante transição de pausa, mantém indicador de download/QC em voo
    } else {
      return null
    }
  }

  const stage = item?.pipelineStage ?? null
  const isRetrying =
    stage === 'reconciling' ||
    activeAsyncJob?.status === 'reconciling' ||
    Boolean(
      item &&
        ((item.status === 'generating' &&
          (item.attempts > 1 || (item.infraRetries ?? 0) > 0 || (item.technicalRetries ?? 0) > 0)) ||
          (item.status === 'pending' &&
            batchRunning &&
            (item.attempts > 0 ||
              (item.infraRetries ?? 0) > 0 ||
              (item.technicalRetries ?? 0) > 0 ||
              Boolean(item.nextAttemptAt) ||
              Boolean(item.pendingReconcileRequestId)))),
    )

  // 1. Baixando arquivo do Flow para o Atlas
  if (stage === 'downloading' || activeAsyncJob?.status === 'downloading') {
    return {
      active: true,
      label: 'Baixando',
      sublabel: 'Importando imagem para o Atlas',
      tone: 'active',
      percent: null,
      mediaKind: 'image',
    }
  }

  // 2. Avaliando qualidade (QC em paralelo — imagem já exibida imediatamente no card!)
  if (stage === 'evaluating_quality' || item?.status === 'qc_reviewing') {
    return {
      active: true,
      label: 'Avaliando qualidade',
      sublabel: 'Imagem já salva · QC em paralelo',
      tone: 'info',
      percent: null,
      mediaKind: 'image',
    }
  }

  // 3. Concluída no Flow -> preparando download imediato
  if (stage === 'completed_in_flow') {
    return {
      active: true,
      label: 'Baixando',
      sublabel: 'Concluída no Flow · iniciando download',
      tone: 'info',
      percent: null,
      mediaKind: 'image',
    }
  }

  // 4. Retentativa / reconciliação após erro transitório ou reprovação QC
  if (isRetrying) {
    const attemptHint =
      item && item.attempts > 1
        ? `Tentativa ${item.attempts}/${item.maxAttempts}`
        : item?.pendingReconcileRequestId || stage === 'reconciling'
          ? 'Reconciliando job no Flow sem duplicar'
          : 'Recuperando falha transitória'
    return {
      active: true,
      label: 'Tentando novamente',
      sublabel: attemptHint,
      tone: 'warning',
      percent: null,
      mediaKind: 'image',
    }
  }

  // 4B. Estados pré-geração / aceite na fila / recuperação de conexão (NUNCA rotular como "Gerando no Flow"!)
  const jobMappedRefStage =
    activeAsyncJob && jobActive
      ? mapCheckpointToFlowPipelineStage(activeAsyncJob.lastCheckpoint, activeAsyncJob.status)
      : null
  const effectivePreGenStage = jobMappedRefStage ?? stage
  if (effectivePreGenStage === 'recovering_connection') {
    return {
      active: true,
      label: 'Recuperando conexão',
      sublabel: 'Reconectando ao Google Flow sem duplicar envio',
      tone: 'warning',
      percent: null,
      mediaKind: 'image',
    }
  }
  if (effectivePreGenStage === 'creating_flow_project') {
    return {
      active: true,
      label: 'Criando projeto no Flow',
      sublabel: 'Aguardando criação/vínculo do projeto remoto',
      tone: 'info',
      percent: null,
      mediaKind: 'image',
    }
  }
  if (effectivePreGenStage === 'preparing_request') {
    return {
      active: true,
      label: 'Preparando solicitação',
      sublabel: 'Validando ingredientes e configurações',
      tone: 'info',
      percent: null,
      mediaKind: 'image',
    }
  }
  if (effectivePreGenStage === 'submitting_to_flow') {
    return {
      active: true,
      label: 'Enviando ao Flow',
      sublabel: 'Submetendo solicitação ao provedor',
      tone: 'info',
      percent: null,
      mediaKind: 'image',
    }
  }
  if (effectivePreGenStage === 'accepted_by_flow') {
    return {
      active: true,
      label: 'Solicitação aceita pelo Flow',
      sublabel: 'Aguardando vaga na fila do FlowPilot (ainda não gerando)',
      tone: 'info',
      percent: null,
      mediaKind: 'image',
    }
  }

  // 5. Gerando no Flow (somente quando confirmado em execução pelo provedor!)
  if (
    stage === 'generating_in_flow' ||
    stage === 'awaiting_result' ||
    item?.status === 'generating' ||
    activeAsyncJob?.status === 'running' ||
    activeAsyncJob?.status === 'awaiting_provider'
  ) {
    if (activeAsyncJob && !hasConfirmedRemoteFlowProcessing(activeAsyncJob, stage)) {
      return {
        active: true,
        label: activeAsyncJob.providerJobId ? 'Solicitação aceita pelo Flow' : 'Preparando solicitação',
        sublabel: activeAsyncJob.providerJobId
          ? 'Aguardando vaga na fila do FlowPilot'
          : 'Preparando envio ao Google Flow',
        tone: 'info',
        percent: null,
        mediaKind: 'image',
      }
    }
    return {
      active: true,
      label: stage === 'awaiting_result' ? 'Aguardando resultado' : 'Gerando no Flow',
      tone: 'active',
      percent: null,
      mediaKind: 'image',
    }
  }

  // 6. Na fila (aguardando vez ou dependências enquanto o lote/tarefa está ativo)
  if (
    activeAsyncJob?.status === 'queued' ||
    (batchRunning &&
      item &&
      (item.status === 'pending' || item.status === 'waiting_dependencies' || stage === 'queued') &&
      node.status !== 'approved' &&
      !node.currentLocalPath)
  ) {
    return {
      active: true,
      label: 'Na fila',
      sublabel: item?.status === 'waiting_dependencies' ? 'Aguardando dependências' : null,
      tone: 'neutral',
      percent: null,
      mediaKind: 'image',
    }
  }

  return null
}

/**
 * Resolve o estado real para a barra de progresso central de um card de Cena (Storyboard e Produção de Mídia),
 * cobrindo tanto geração/QC de frames iniciais quanto geração/download de vídeos (Veo B-roll / LTX).
 * Mostra porcentagem numérica SOMENTE quando houver progresso real verificável; caso contrário `percent: null` (indeterminada).
 */
export function resolveSceneCardProgress(
  vm: StudioSceneViewModel,
  frameBatch?: SceneFrameBatchRecord | null,
  comfyBatch?: ComfySceneBatchRecord | null,
): CardGenerationProgressState | null {
  const batchRunning = frameBatch?.status === 'running'
  const item = frameBatch?.items?.[String(vm.sceneNumber)] ?? null
  const comfyItem = vm.category !== 'NARRATIVE_BROLL' ? (comfyBatch?.items?.[String(vm.sceneNumber)] ?? null) : null
  const job = vm.activeJob && isJobActiveStatus(vm.activeJob.status) ? vm.activeJob : null

  const isFrameJob = Boolean(
    job && (job.toolName.includes('frame') || job.toolName === 'flow_generate_image'),
  )
  const isVideoJob = Boolean(
    job &&
      (job.toolName.includes('video') ||
        job.toolName.includes('broll') ||
        job.toolName.includes('lipsync') ||
        job.toolName.includes('comfy')),
  )
  const isComfyJob = Boolean(
    job && (job.toolName.includes('lipsync') || job.toolName.includes('comfy')),
  )

  // --- ETAPA EXPLÍCITA DA FILA CONTROLADA COMFYUI (MÁX. 3 SIMULTÂNEAS) ---
  if (comfyItem) {
    if (comfyItem.state === 'preparing') {
      return {
        active: true,
        label: COMFY_SCENE_STATE_LABELS.preparing,
        sublabel: comfyItem.stageLabel || 'Preparando job/payload ComfyUI',
        tone: 'info',
        percent:
          typeof comfyItem.progressPercent === 'number' && Number.isFinite(comfyItem.progressPercent)
            ? Math.max(0, Math.min(100, Math.round(comfyItem.progressPercent)))
            : null,
        mediaKind: 'video',
      }
    }
    if (comfyItem.state === 'generating') {
      return {
        active: true,
        label: COMFY_SCENE_STATE_LABELS.generating,
        sublabel: comfyItem.stageLabel || 'Performance LTX-2.3',
        tone: 'active',
        percent:
          typeof comfyItem.progressPercent === 'number' && Number.isFinite(comfyItem.progressPercent)
            ? Math.max(0, Math.min(100, Math.round(comfyItem.progressPercent)))
            : null,
        mediaKind: 'video',
      }
    }
    if (comfyItem.state === 'importing') {
      return {
        active: true,
        label: COMFY_SCENE_STATE_LABELS.importing,
        sublabel: comfyItem.stageLabel || 'Baixando e importando vídeo para o Atlas',
        tone: 'info',
        percent:
          typeof comfyItem.progressPercent === 'number' && Number.isFinite(comfyItem.progressPercent)
            ? Math.max(0, Math.min(100, Math.round(comfyItem.progressPercent)))
            : null,
        mediaKind: 'video',
      }
    }
    if (
      comfyItem.state === 'queued' &&
      (comfyBatch?.status === 'running' || comfyBatch?.status === 'queued')
    ) {
      return {
        active: true,
        label: COMFY_SCENE_STATE_LABELS.queued,
        sublabel: `Aguardando vaga no ComfyUI (máx. ${comfyBatch.maxConcurrency})`,
        tone: 'neutral',
        percent: null,
        mediaKind: 'video',
      }
    }
  }

  // --- ETAPA DE FRAME INICIAL (IMAGEM) ---
  if (
    item?.framePipelineStage === 'downloading' ||
    item?.frameDownloadStatus === 'downloading' ||
    (isFrameJob && job?.status === 'downloading')
  ) {
    return {
      active: true,
      label: 'Baixando',
      sublabel: 'Importando frame para o Atlas',
      tone: 'active',
      percent: null,
      mediaKind: 'image',
    }
  }

  if (
    item?.framePipelineStage === 'evaluating_quality' ||
    item?.status === 'qc_reviewing' ||
    item?.status === 'evaluating_existing'
  ) {
    return {
      active: true,
      label: 'Avaliando qualidade',
      sublabel: 'Frame já salvo · QC em paralelo',
      tone: 'info',
      percent: null,
      mediaKind: 'image',
    }
  }

  if (item?.framePipelineStage === 'completed_in_flow') {
    return {
      active: true,
      label: 'Baixando',
      sublabel: 'Frame concluído no Flow',
      tone: 'info',
      percent: null,
      mediaKind: 'image',
    }
  }

  const isFrameRetrying =
    item?.framePipelineStage === 'reconciling' ||
    (isFrameJob && job?.status === 'reconciling') ||
    (item?.status === 'generating' && item.attempts > 1) ||
    (batchRunning && item?.status === 'pending' && item.attempts > 0)

  if (isFrameRetrying) {
    return {
      active: true,
      label: 'Tentando novamente',
      sublabel:
        item && item.attempts > 0
          ? `Frame · tentativa ${Math.min(item.maxAttempts, Math.max(1, item.attempts))}/${item.maxAttempts}`
          : 'Reconciliando frame no Flow',
      tone: 'warning',
      percent: null,
      mediaKind: 'image',
    }
  }

  const mappedFrameJobStage =
    isFrameJob && job ? mapCheckpointToFlowPipelineStage(job.lastCheckpoint, job.status) : null
  const effectiveFrameStage = mappedFrameJobStage ?? item?.framePipelineStage ?? null
  if (effectiveFrameStage === 'recovering_connection') {
    return {
      active: true,
      label: 'Recuperando conexão',
      sublabel: 'Reconectando frame no Google Flow',
      tone: 'warning',
      percent: null,
      mediaKind: 'image',
    }
  }
  if (
    effectiveFrameStage === 'creating_flow_project' ||
    effectiveFrameStage === 'preparing_request' ||
    effectiveFrameStage === 'submitting_to_flow' ||
    effectiveFrameStage === 'accepted_by_flow'
  ) {
    const t = translateFlowMediaPipelineStage(effectiveFrameStage)
    return {
      active: true,
      label: t.label as CardGenerationStageLabel,
      sublabel: effectiveFrameStage === 'accepted_by_flow' ? 'Aguardando vaga na fila do Flow' : 'Frame inicial',
      tone: t.tone,
      percent: null,
      mediaKind: 'image',
    }
  }

  if (
    item?.framePipelineStage === 'generating_in_flow' ||
    item?.framePipelineStage === 'awaiting_result' ||
    item?.status === 'generating' ||
    (isFrameJob && (job?.status === 'running' || job?.status === 'awaiting_provider'))
  ) {
    if (isFrameJob && job && !hasConfirmedRemoteFlowProcessing(job, item?.framePipelineStage)) {
      return {
        active: true,
        label: job.providerJobId ? 'Solicitação aceita pelo Flow' : 'Preparando solicitação',
        sublabel: job.providerJobId ? 'Aguardando vaga na fila do Flow' : 'Frame inicial',
        tone: 'info',
        percent: null,
        mediaKind: 'image',
      }
    }
    return {
      active: true,
      label: item?.framePipelineStage === 'awaiting_result' ? 'Aguardando resultado' : 'Gerando no Flow',
      sublabel: 'Frame inicial',
      tone: 'active',
      percent: null,
      mediaKind: 'image',
    }
  }

  // --- ETAPA DE VÍDEO (B-ROLL VEO OU PERFORMANCE LTX) ---
  if (
    item?.videoPipelineStage === 'downloading' ||
    item?.videoDownloadStatus === 'downloading' ||
    (isVideoJob && job?.status === 'downloading')
  ) {
    return {
      active: true,
      label: isComfyJob ? COMFY_SCENE_STATE_LABELS.importing : 'Baixando',
      sublabel: isComfyJob ? 'Baixando vídeo LTX-2.3' : 'Baixando vídeo do Flow',
      tone: isComfyJob ? 'info' : 'active',
      percent:
        isComfyJob &&
        typeof job?.progressPercent === 'number' &&
        job.progressPercent > 0 &&
        job.progressPercent < 100
          ? Math.round(job.progressPercent)
          : null,
      mediaKind: 'video',
    }
  }

  if (item?.videoPipelineStage === 'completed_in_flow') {
    return {
      active: true,
      label: 'Baixando',
      sublabel: 'Vídeo concluído no Flow',
      tone: 'info',
      percent: null,
      mediaKind: 'video',
    }
  }

  const isVideoRetrying =
    item?.videoPipelineStage === 'reconciling' ||
    (isVideoJob && job?.status === 'reconciling') ||
    (item?.videoStatus === 'generating' && (item.videoAttempts ?? 1) > 1)

  if (isVideoRetrying) {
    return {
      active: true,
      label: 'Tentando novamente',
      sublabel: isComfyJob ? 'Vídeo LTX-2.3' : 'Vídeo B-roll no Flow',
      tone: 'warning',
      percent: null,
      mediaKind: 'video',
    }
  }

  const mappedVideoJobStage =
    !isComfyJob && isVideoJob && job ? mapCheckpointToFlowPipelineStage(job.lastCheckpoint, job.status) : null
  const effectiveVideoStage = mappedVideoJobStage ?? item?.videoPipelineStage ?? null
  if (!isComfyJob && effectiveVideoStage === 'recovering_connection') {
    return {
      active: true,
      label: 'Recuperando conexão',
      sublabel: 'Reconectando vídeo B-roll no Flow',
      tone: 'warning',
      percent: null,
      mediaKind: 'video',
    }
  }
  if (
    !isComfyJob &&
    (effectiveVideoStage === 'creating_flow_project' ||
      effectiveVideoStage === 'preparing_request' ||
      effectiveVideoStage === 'submitting_to_flow' ||
      effectiveVideoStage === 'accepted_by_flow')
  ) {
    const t = translateFlowMediaPipelineStage(effectiveVideoStage)
    return {
      active: true,
      label: t.label as CardGenerationStageLabel,
      sublabel: effectiveVideoStage === 'accepted_by_flow' ? 'Aguardando vaga na fila Veo' : 'Vídeo B-roll Veo',
      tone: t.tone,
      percent: null,
      mediaKind: 'video',
    }
  }

  if (
    item?.videoPipelineStage === 'generating_in_flow' ||
    item?.videoPipelineStage === 'awaiting_result' ||
    item?.videoStatus === 'generating' ||
    (isVideoJob && (job?.status === 'running' || job?.status === 'awaiting_provider'))
  ) {
    if (!isComfyJob && isVideoJob && job && !hasConfirmedRemoteFlowProcessing(job, item?.videoPipelineStage)) {
      return {
        active: true,
        label: job.providerJobId ? 'Solicitação aceita pelo Flow' : 'Preparando solicitação',
        sublabel: job.providerJobId ? 'Aguardando vaga na fila Veo' : 'Vídeo B-roll Veo',
        tone: 'info',
        percent: null,
        mediaKind: 'video',
      }
    }
    return {
      active: true,
      label: isComfyJob ? COMFY_SCENE_STATE_LABELS.generating : 'Gerando no Flow',
      sublabel: isComfyJob ? job?.stageLabel || 'Performance LTX-2.3' : 'Vídeo B-roll Veo',
      tone: 'active',
      percent:
        isComfyJob &&
        typeof job?.progressPercent === 'number' &&
        job.progressPercent > 0 &&
        job.progressPercent < 100
          ? Math.round(job.progressPercent)
          : null,
      mediaKind: 'video',
    }
  }

  // --- NA FILA ---
  if (job?.status === 'queued') {
    return {
      active: true,
      label: 'Na fila',
      sublabel: isVideoJob ? 'Vídeo aguardando vez' : 'Frame aguardando vez',
      tone: 'neutral',
      percent: null,
      mediaKind: isVideoJob ? 'video' : 'image',
    }
  }

  if (batchRunning && item) {
    if (item.status === 'pending' && !vm.latestFrame?.localPath) {
      return {
        active: true,
        label: 'Na fila',
        sublabel: 'Frame aguardando vez',
        tone: 'neutral',
        percent: null,
        mediaKind: 'image',
      }
    }
    if (
      item.category === 'NARRATIVE_BROLL' &&
      frameBatch?.autoChainBrollVideos !== false &&
      item.videoStatus === 'ready_to_generate' &&
      !vm.latestVideo?.localPath
    ) {
      return {
        active: true,
        label: 'Na fila',
        sublabel: 'Vídeo B-roll aguardando vez',
        tone: 'neutral',
        percent: null,
        mediaKind: 'video',
      }
    }
  }

  return null
}

export interface StudioSceneViewModel {
  scene: AiStudioIpcStoryboardScene
  sceneId: string
  sceneNumber: number
  category: StoryboardSceneCategory
  videoEngine: StoryboardVideoEngine
  musicalSection: string
  lyricExcerpt: string
  framing: string
  cameraAngle: string
  focalLength: string
  cameraMotion: string
  bodyMotion: string
  emotionalExpression: string
  spatialPosition: string
  lighting: string
  editorialJustification: string
  editorialTransitionNote: string
  participants: string[]
  instruments: string[]
  referenceIds: string[]
  referenceLabels: string[]
  qcCriteria: string[]
  editDurationSec: number
  genDurationSec: number
  latestFrame: AiStudioSceneAssetRecord | null
  frameVersions: AiStudioSceneAssetRecord[]
  latestVideo: AiStudioSceneAssetRecord | null
  videoVersions: AiStudioSceneAssetRecord[]
  frameEligibility: SceneFrameLtx25Eligibility
  frameStatus: 'missing' | 'pending' | 'approved' | 'rejected' | 'running' | 'error'
  videoStatus: 'missing' | 'pending' | 'approved' | 'rejected' | 'running' | 'error'
  activeJob: AiStudioIpcAsyncJob | null
  lastFailedJob: AiStudioIpcAsyncJob | null
  frameAudits: AiStudioGenerationReferenceAuditRecord[]
}

function strAttr(attrs: Record<string, unknown>, key: string, fallback = ''): string {
  const val = attrs[key]
  return typeof val === 'string' && val.trim() ? val.trim() : fallback
}

function strArrayAttr(attrs: Record<string, unknown>, key: string): string[] {
  const val = attrs[key]
  if (!Array.isArray(val)) return []
  return val.map((v) => String(v ?? '').trim()).filter(Boolean)
}

export interface SceneCardStatusDisplay {
  label: string
  tone: StudioTone
  pulsing?: boolean
  bannerText?: string | null
  diagnostic?: string | null
}

/**
 * Traduz o estado exato do frame para os rótulos operacionais do Storyboard:
 * Frame pendente · Gerando frame · QC avaliando frame · Frame aprovado · Frame rejeitado · Regenerando frame
 */
export function resolveSceneFrameStatusUi(
  vm: StudioSceneViewModel,
  batchItem?: SceneFrameBatchItemState | null,
  isBatchActiveScene = false,
): SceneCardStatusDisplay {
  if (batchItem) {
    if (batchItem.framePipelineStage) {
      switch (batchItem.framePipelineStage) {
        case 'creating_flow_project':
          return { label: 'Criando projeto no Flow', tone: 'info', pulsing: true }
        case 'preparing_request':
          return { label: 'Preparando solicitação', tone: 'info', pulsing: true }
        case 'submitting_to_flow':
          return { label: 'Enviando ao Flow', tone: 'info', pulsing: true }
        case 'accepted_by_flow':
          return { label: 'Solicitação aceita pelo Flow', tone: 'info', pulsing: false }
        case 'generating_in_flow':
          return {
            label: batchItem.attempts > 1 ? 'Regenerando no Flow' : 'Gerando no Flow',
            tone: 'active',
            pulsing: true,
          }
        case 'awaiting_result':
          return { label: 'Aguardando resultado', tone: 'active', pulsing: true }
        case 'completed_in_flow':
          return { label: 'Concluída no Flow', tone: 'info', pulsing: true }
        case 'downloading':
          return { label: 'Baixando', tone: 'active', pulsing: true }
        case 'saved_in_atlas':
          return { label: 'Salva no Atlas', tone: 'info', pulsing: false }
        case 'evaluating_quality':
          return { label: 'Avaliando qualidade', tone: 'active', pulsing: true }
        case 'recovering_connection':
          return { label: 'Recuperando conexão', tone: 'warning', pulsing: true }
        case 'reconciling':
          return { label: 'Reconciliando no Flow', tone: 'warning', pulsing: true }
        case 'needs_intervention':
          return { label: 'Intervenção realmente necessária', tone: 'danger', pulsing: false }
        default:
          break
      }
    }
    if (batchItem.frameDownloadStatus === 'downloading') {
      return { label: 'Baixando frame', tone: 'active', pulsing: true }
    }
    if (batchItem.status === 'evaluating_existing' || batchItem.status === 'qc_reviewing') {
      return { label: 'QC avaliando frame', tone: 'active', pulsing: true }
    }
    if (batchItem.status === 'generating' || isBatchActiveScene) {
      if (batchItem.status === 'generating' || (isBatchActiveScene && batchItem.videoStatus !== 'generating')) {
        return {
          label: batchItem.attempts > 1 ? 'Regenerando frame' : 'Gerando frame',
          tone: 'active',
          pulsing: true,
        }
      }
    }
    if (batchItem.status === 'pending' && batchItem.attempts > 0) {
      return {
        label: 'Regenerando frame',
        tone: 'warning',
        pulsing: true,
        diagnostic: batchItem.lastError,
      }
    }
  }

  switch (vm.frameStatus) {
    case 'approved':
      return { label: 'Frame aprovado', tone: 'success' }
    case 'running':
      return {
        label: batchItem && batchItem.attempts > 1 ? 'Regenerando frame' : 'Gerando frame',
        tone: 'active',
        pulsing: true,
      }
    case 'rejected':
      return {
        label: 'Frame rejeitado',
        tone: 'danger',
        diagnostic: batchItem?.lastError ?? vm.frameEligibility.reason,
      }
    case 'error':
      return {
        label: 'Frame rejeitado',
        tone: 'danger',
        diagnostic: batchItem?.lastError ?? vm.lastFailedJob?.errorMessage ?? null,
      }
    case 'pending':
      return { label: 'QC avaliando frame', tone: 'warning' }
    case 'missing':
    default:
      return { label: 'Frame pendente', tone: 'neutral' }
  }
}

export interface ComfyMediaCounters {
  hasComfyWork: boolean
  maxConcurrency: number
  generatingCount: number
  importingCount: number
  inProgressCount: number
  queuedCount: number
  completedCount: number
  failedCount: number
  pausedCount: number
  totalPerformanceScenes: number
}

/**
 * Calcula os contadores consolidados de cenas ComfyUI para o cabeçalho de "Mídias da Produção":
 * - Em andamento (`preparing` + `generating` + `importing`, discriminando slots ativos e importando)
 * - Na fila (`queued`)
 * - Concluídas (`completed` ou vídeo já salvo no Atlas)
 */
export function computeComfyMediaCounters(
  sceneVms: StudioSceneViewModel[],
  comfyBatch?: ComfySceneBatchRecord | null,
): ComfyMediaCounters {
  const perfVms = sceneVms.filter((vm) => vm.category !== 'NARRATIVE_BROLL')
  const seenScenes = new Set<number>()

  let generatingCount = 0
  let importingCount = 0
  let queuedCount = 0
  let completedCount = 0
  let failedCount = 0
  let pausedCount = 0

  for (const vm of perfVms) {
    seenScenes.add(vm.sceneNumber)
    const comfyItem = comfyBatch?.items?.[String(vm.sceneNumber)] ?? null
    if (comfyItem) {
      switch (comfyItem.state) {
        case 'preparing':
        case 'generating':
          generatingCount += 1
          break
        case 'importing':
          importingCount += 1
          break
        case 'queued':
          queuedCount += 1
          break
        case 'completed':
          completedCount += 1
          break
        case 'failed':
          failedCount += 1
          break
        case 'paused':
          pausedCount += 1
          break
      }
      continue
    }
    if (vm.latestVideo && vm.videoStatus !== 'rejected' && vm.videoStatus !== 'running') {
      completedCount += 1
    } else if (vm.videoStatus === 'running') {
      generatingCount += 1
    } else if (vm.videoStatus === 'error') {
      failedCount += 1
    }
  }

  if (comfyBatch) {
    for (const num of comfyBatch.orderedSceneNumbers) {
      if (seenScenes.has(num)) continue
      const comfyItem = comfyBatch.items[String(num)]
      if (!comfyItem) continue
      switch (comfyItem.state) {
        case 'preparing':
        case 'generating':
          generatingCount += 1
          break
        case 'importing':
          importingCount += 1
          break
        case 'queued':
          queuedCount += 1
          break
        case 'completed':
          completedCount += 1
          break
        case 'failed':
          failedCount += 1
          break
        case 'paused':
          pausedCount += 1
          break
      }
    }
  }

  return {
    hasComfyWork: Boolean(comfyBatch || perfVms.length > 0),
    maxConcurrency: comfyBatch?.maxConcurrency ?? DEFAULT_COMFY_SCENE_CONCURRENCY,
    generatingCount,
    importingCount,
    inProgressCount: generatingCount + importingCount,
    queuedCount,
    completedCount,
    failedCount,
    pausedCount,
    totalPerformanceScenes: Math.max(perfVms.length, comfyBatch?.totalCount ?? 0),
  }
}

/**
 * Traduz o estado exato do vídeo B-roll (Frame B-roll → QC → Vídeo B-roll) ou performance ComfyUI
 * (Na fila · Preparando · Gerando no ComfyUI · Importando para o Atlas · Concluído · Falhou · Pausada · Cancelada).
 */
export function resolveSceneVideoStatusUi(
  vm: StudioSceneViewModel,
  batchItem?: SceneFrameBatchItemState | null,
  autoChainBroll = true,
  comfyItem?: ComfySceneBatchItemState | null,
): SceneCardStatusDisplay | null {
  if (vm.category !== 'NARRATIVE_BROLL') {
    if (comfyItem) {
      switch (comfyItem.state) {
        case 'queued':
          return {
            label: COMFY_SCENE_STATE_LABELS.queued,
            tone: 'neutral',
            bannerText: 'Na fila do ComfyUI',
          }
        case 'preparing':
          return {
            label: COMFY_SCENE_STATE_LABELS.preparing,
            tone: 'info',
            pulsing: true,
            bannerText: comfyItem.stageLabel || 'Preparando job/payload',
          }
        case 'generating':
          return {
            label: COMFY_SCENE_STATE_LABELS.generating,
            tone: 'active',
            pulsing: true,
            bannerText: comfyItem.stageLabel || 'Gerando no ComfyUI',
          }
        case 'importing':
          return {
            label: COMFY_SCENE_STATE_LABELS.importing,
            tone: 'info',
            pulsing: true,
            bannerText: comfyItem.stageLabel || 'Importando para o Atlas',
          }
        case 'completed':
          return {
            label: COMFY_SCENE_STATE_LABELS.completed,
            tone: 'success',
            bannerText: 'Concluído',
          }
        case 'failed':
          return {
            label: COMFY_SCENE_STATE_LABELS.failed,
            tone: 'danger',
            bannerText: comfyItem.errorMessage || 'Falhou',
            diagnostic: comfyItem.errorMessage || undefined,
          }
        case 'paused':
          return {
            label: COMFY_SCENE_STATE_LABELS.paused,
            tone: 'warning',
            bannerText: 'Pausada pelo usuário',
          }
        case 'cancelled':
          return {
            label: COMFY_SCENE_STATE_LABELS.cancelled,
            tone: 'neutral',
            bannerText: 'Cancelada pelo usuário',
          }
      }
    }
    if (vm.videoStatus === 'missing') return null
    if (vm.videoStatus === 'running') {
      return { label: COMFY_SCENE_STATE_LABELS.generating, tone: 'active', pulsing: true }
    }
    if (vm.videoStatus === 'approved' || vm.videoStatus === 'pending') {
      return { label: COMFY_SCENE_STATE_LABELS.completed, tone: 'success' }
    }
    if (vm.videoStatus === 'rejected' || vm.videoStatus === 'error') {
      return { label: COMFY_SCENE_STATE_LABELS.failed, tone: 'danger' }
    }
    return null
  }

  // Vídeo já gerado em disco e não rejeitado
  if (vm.latestVideo && vm.videoStatus !== 'rejected' && vm.videoStatus !== 'running') {
    return {
      label: 'Vídeo concluído',
      tone: 'success',
      bannerText: 'Vídeo concluído',
    }
  }

  if (batchItem?.videoPipelineStage === 'completed_in_flow') {
    return {
      label: 'Concluída no Flow',
      tone: 'info',
      pulsing: true,
      bannerText: 'Vídeo concluído no Flow · iniciando download',
    }
  }

  if (batchItem?.videoPipelineStage === 'downloading' || batchItem?.videoDownloadStatus === 'downloading') {
    return {
      label: batchItem?.videoPipelineStage === 'downloading' ? 'Baixando' : 'Baixando vídeo B-roll',
      tone: 'active',
      pulsing: true,
      bannerText: 'Baixando e validando MP4',
    }
  }

  if (batchItem?.videoPipelineStage === 'saved_in_atlas') {
    return {
      label: 'Salva no Atlas',
      tone: 'success',
      bannerText: 'Vídeo salvo no Atlas',
    }
  }

  if (vm.videoStatus === 'running' || batchItem?.videoStatus === 'generating') {
    return {
      label: batchItem?.videoPipelineStage === 'generating_in_flow' ? 'Gerando no Flow' : 'Gerando vídeo B-roll',
      tone: 'active',
      pulsing: true,
      bannerText: 'Vídeo B-roll em geração',
    }
  }

  if (batchItem?.videoStatus === 'completed' || batchItem?.videoStatus === 'skipped_already_completed') {
    return {
      label: 'Vídeo concluído',
      tone: 'success',
      bannerText: 'Vídeo concluído',
    }
  }

  if (batchItem?.videoStatus === 'paused_needs_intervention') {
    const rec = batchItem.videoReconciliation
    if (rec?.state === 'processing') {
      return {
        label: 'Reconciliando no Google Flow',
        tone: 'warning',
        pulsing: true,
        bannerText: 'Verificando status real no Google Flow (sem duplicar)',
        diagnostic: rec.summary || batchItem.lastVideoError || null,
      }
    }
    if (rec?.state === 'indeterminate') {
      return {
        label: 'Aguardando confirmação no Flow',
        tone: 'warning',
        bannerText: 'Reconciliação automática pendente (sem duplicar)',
        diagnostic: rec.summary || batchItem.lastVideoError || null,
      }
    }
    return {
      label: 'Vídeo pausado aguardando intervenção',
      tone: 'warning',
      bannerText: 'Vídeo pausado aguardando intervenção',
      diagnostic: batchItem.lastVideoError ?? null,
    }
  }

  if (batchItem?.videoStatus === 'error' || vm.videoStatus === 'error' || vm.videoStatus === 'rejected') {
    return {
      label: 'Vídeo com erro',
      tone: 'danger',
      bannerText: 'Vídeo com erro',
      diagnostic: batchItem?.lastVideoError ?? vm.lastFailedJob?.errorMessage ?? null,
    }
  }

  const frameReadyAndApproved =
    vm.frameStatus === 'approved' && vm.frameEligibility.allowed && Boolean(vm.latestFrame?.localPath)

  if (batchItem?.videoStatus === 'ready_to_generate' || (frameReadyAndApproved && autoChainBroll)) {
    return {
      label: 'Vídeo pronto para gerar',
      tone: 'info',
      pulsing: batchItem?.videoStatus === 'ready_to_generate',
      bannerText:
        batchItem?.videoStatus === 'ready_to_generate'
          ? 'Frame aprovado · iniciando vídeo automaticamente'
          : 'Frame aprovado · pronto para vídeo automático',
    }
  }

  return {
    label: 'Vídeo aguardando frame aprovado',
    tone: 'neutral',
    bannerText: null,
    diagnostic: batchItem?.lastVideoError ?? null,
  }
}

export function buildSceneViewModels(
  snapshot: AiStudioIpcWorkspaceSnapshot,
): StudioSceneViewModel[] {
  const nodesMap = snapshot.dependencyGraph?.graph.nodes ?? {}
  const sorted = [...snapshot.storyboardScenes].sort(
    (a, b) => a.sceneNumber - b.sceneNumber || a.editStartSec - b.editStartSec,
  )

  return sorted.map((scene) => {
    const attrs = scene.attributes ?? {}
    const category = resolveStoryboardSceneCategory(scene)
    const videoEngine = engineForStoryboardCategory(category)
    const fallbackPrefix =
      category === 'NARRATIVE_BROLL' ? 'B' : category === 'INSTRUMENTAL_PERFORMANCE' ? 'I' : 'V'
    const sceneId =
      strAttr(attrs, 'sceneId') || `${fallbackPrefix}${String(scene.sceneNumber).padStart(2, '0')}`

    const sceneAssets = snapshot.sceneAssets
      .filter((a) => a.sceneNumber === scene.sceneNumber)
      .sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))

    const frameVersions = sceneAssets.filter((a) => a.assetRole === 'frame_image')
    const videoVersions = sceneAssets.filter(
      (a) => a.assetRole === 'lipsync_video' || a.assetRole === 'broll_video',
    )
    // Prioriza uma versão aprovada e elegível já existente (ex.: I04 v1 aprovada antes de v2 pendente)
    // para evitar divergência de contadores e regeneração desnecessária.
    const latestFrame =
      frameVersions.find(
        (f) => f.approvalStatus === 'approved' && evaluateSceneFrameLtx25Eligibility(f).allowed,
      ) ??
      frameVersions[0] ??
      null
    const latestVideo =
      videoVersions.find((v) => v.approvalStatus === 'approved') ??
      videoVersions[0] ??
      null
    const frameEligibility = evaluateSceneFrameLtx25Eligibility(latestFrame)

    const sceneJobs = snapshot.asyncJobs
      .filter((j) => j.sceneNumber === scene.sceneNumber)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const activeJob = sceneJobs.find((j) => isJobActiveStatus(j.status)) ?? null
    const lastFailedJob = sceneJobs.find((j) => j.status === 'failed') ?? null

    const isFrameRunning = Boolean(
      activeJob && (activeJob.toolName.includes('frame') || activeJob.toolName === 'flow_generate_image'),
    )
    const isVideoRunning = Boolean(
      activeJob &&
      (activeJob.toolName.includes('lipsync') ||
        activeJob.toolName.includes('comfy') ||
        activeJob.toolName.includes('video') ||
        activeJob.toolName.includes('broll')),
    )

    let frameStatus: StudioSceneViewModel['frameStatus'] = 'missing'
    if (isFrameRunning) frameStatus = 'running'
    else if (latestFrame) {
      if (!frameEligibility.allowed && frameEligibility.qcDecision === 'rejected') {
        frameStatus = 'rejected'
      } else if (latestFrame.approvalStatus === 'rejected') {
        frameStatus = 'rejected'
      } else if (latestFrame.approvalStatus === 'approved' || frameEligibility.qcDecision === 'approved') {
        frameStatus = 'approved'
      } else {
        frameStatus = 'pending'
      }
    } else if (lastFailedJob && (lastFailedJob.toolName.includes('frame') || lastFailedJob.toolName === 'flow_generate_image')) {
      frameStatus = 'error'
    }

    let videoStatus: StudioSceneViewModel['videoStatus'] = 'missing'
    if (isVideoRunning) videoStatus = 'running'
    else if (latestVideo) {
      videoStatus =
        latestVideo.approvalStatus === 'approved'
          ? 'approved'
          : latestVideo.approvalStatus === 'rejected'
            ? 'rejected'
            : 'pending'
    } else if (
      lastFailedJob &&
      (lastFailedJob.toolName.includes('lipsync') ||
        lastFailedJob.toolName.includes('comfy') ||
        lastFailedJob.toolName.includes('video') ||
        lastFailedJob.toolName.includes('broll'))
    ) {
      videoStatus = 'error'
    }

    const referenceIds = strArrayAttr(attrs, 'referenceIds')
    const rawRefLabels = strArrayAttr(attrs, 'referenceLabels')
    const referenceLabels =
      rawRefLabels.length > 0
        ? rawRefLabels
        : referenceIds.map((rid) => nodesMap[rid]?.label || rid)

    const frameAudits = snapshot.generationReferenceAudits
      .filter(
        (a) =>
          a.targetKind === 'scene_frame' &&
          (a.targetRefOrSceneId === sceneId ||
            a.targetRefOrSceneId === scene.id ||
            a.targetRefOrSceneId === `scene_${scene.sceneNumber}`),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))

    return {
      scene,
      sceneId,
      sceneNumber: scene.sceneNumber,
      category,
      videoEngine,
      musicalSection: strAttr(attrs, 'musicalSection', scene.intervalClass || 'Seção musical'),
      lyricExcerpt: strAttr(attrs, 'lyricExcerpt'),
      framing: strAttr(attrs, 'framing', 'Plano médio'),
      cameraAngle: strAttr(attrs, 'cameraAngle', 'Altura dos olhos'),
      focalLength: strAttr(attrs, 'focalLength', '50mm'),
      cameraMotion: strAttr(attrs, 'cameraMotion', 'Movimento sutil'),
      bodyMotion: strAttr(attrs, 'bodyMotion'),
      emotionalExpression: strAttr(attrs, 'emotionalExpression'),
      spatialPosition: strAttr(attrs, 'spatialPosition'),
      lighting: strAttr(attrs, 'lighting'),
      editorialJustification: strAttr(attrs, 'editorialJustification'),
      editorialTransitionNote: strAttr(attrs, 'editorialTransitionNote'),
      participants: strArrayAttr(attrs, 'participants'),
      instruments: strArrayAttr(attrs, 'instruments'),
      referenceIds,
      referenceLabels,
      qcCriteria: strArrayAttr(attrs, 'qcCriteria'),
      editDurationSec: Math.max(0, scene.editEndSec - scene.editStartSec),
      genDurationSec: Math.max(0, scene.genEndSec - scene.genStartSec),
      latestFrame,
      frameVersions,
      latestVideo,
      videoVersions,
      frameEligibility,
      frameStatus,
      videoStatus,
      activeJob,
      lastFailedJob,
      frameAudits,
    }
  })
}

/**
 * Modo Flow manual: cenas que ainda pedem trabalho no Flow, pela mesma regra do kit (`resolveManualFlowSceneStatusFromAssets`).
 * Usada pelo contador da aba "Criar no Flow" e pelo card "Cenas", para baterem com a lista do kit.
 */
export function countManualFlowScenesToGenerate(scenes: StudioSceneViewModel[]): number {
  return scenes.filter((vm) =>
    isManualFlowSceneToGenerate({
      status: resolveManualFlowSceneStatusFromAssets(vm.category === 'NARRATIVE_BROLL', [
        ...vm.frameVersions,
        ...vm.videoVersions,
      ]),
    }),
  ).length
}

export function filterSceneViewModels(
  scenes: StudioSceneViewModel[],
  filter: StoryboardFilterKey,
  searchQuery: string,
): StudioSceneViewModel[] {
  const q = searchQuery.trim().toLowerCase()
  return scenes.filter((vm) => {
    switch (filter) {
      case 'singer':
        if (vm.category !== 'VOCAL_PERFORMANCE') return false
        break
      case 'band':
        if (vm.category !== 'INSTRUMENTAL_PERFORMANCE') return false
        break
      case 'broll':
        if (vm.category !== 'NARRATIVE_BROLL') return false
        break
      case 'waiting':
        if (vm.frameStatus !== 'missing' && vm.videoStatus !== 'missing') return false
        break
      case 'running':
        if (!vm.activeJob) return false
        break
      case 'approved':
        if (vm.videoStatus !== 'approved' && !(vm.frameStatus === 'approved' && !vm.latestVideo)) {
          return false
        }
        break
      case 'rejected':
        if (vm.frameStatus !== 'rejected' && vm.videoStatus !== 'rejected') return false
        break
      case 'error':
        if (vm.frameStatus !== 'error' && vm.videoStatus !== 'error' && !vm.lastFailedJob) {
          return false
        }
        break
      case 'all':
      default:
        break
    }

    if (!q) return true
    return (
      vm.sceneId.toLowerCase().includes(q) ||
      String(vm.sceneNumber).includes(q) ||
      vm.lyricExcerpt.toLowerCase().includes(q) ||
      vm.musicalSection.toLowerCase().includes(q) ||
      vm.framing.toLowerCase().includes(q) ||
      vm.participants.some((p) => p.toLowerCase().includes(q))
    )
  })
}

export function pickProductionThumbnailPath(
  snapshot: AiStudioIpcWorkspaceSnapshot | null,
  artistCard?: ArtistIdentitySummaryCard | null,
): string | null {
  if (snapshot) {
    // 1. Frame limpo de cena; quem canta vem antes, porque capa de clipe pede rosto
    const goodFrames = snapshot.sceneAssets.filter(
      (a) => a.assetRole === 'frame_image' && a.approvalStatus !== 'rejected' && Boolean(a.localPath),
    )
    const vocalScenes = new Set(
      snapshot.storyboardScenes.filter((scene) => resolveStoryboardSceneCategory(scene) === 'VOCAL_PERFORMANCE').map((scene) => scene.sceneNumber),
    )
    const goodFrame = goodFrames.find((a) => vocalScenes.has(a.sceneNumber)) ?? goodFrames[0]
    if (goodFrame?.localPath) return goodFrame.localPath

    const nodes = Object.values(snapshot.dependencyGraph?.graph.nodes ?? {})
    // 2. Stage master composition / wide shot
    const stageMaster = nodes.find(
      (n) =>
        (n.nodeKind === 'stage_master_composition' || n.roleCategory === 'stage_wide_shot') &&
        Boolean(n.currentLocalPath),
    )
    if (stageMaster?.currentLocalPath) return stageMaster.currentLocalPath

    // 3. Singer production look
    const singerLook = nodes.find(
      (n) =>
        (n.nodeKind === 'singer_wardrobe' || n.roleCategory === 'singer_look') &&
        Boolean(n.currentLocalPath),
    )
    if (singerLook?.currentLocalPath) return singerLook.currentLocalPath

    // 4. Any approved reference with image
    const anyApproved = nodes.find((n) => n.status === 'approved' && Boolean(n.currentLocalPath))
    if (anyApproved?.currentLocalPath) return anyApproved.currentLocalPath

    // 5. Artist profile official image
    if (snapshot.artistProfile?.primaryOfficialImagePath) {
      return snapshot.artistProfile.primaryOfficialImagePath
    }
    if (snapshot.artistProfile?.permanentCharacterSheetPath) {
      return snapshot.artistProfile.permanentCharacterSheetPath
    }
  }

  if (artistCard?.primaryOfficialImagePath) return artistCard.primaryOfficialImagePath
  if (artistCard?.permanentCharacterSheetPath) return artistCard.permanentCharacterSheetPath
  return null
}

export function formatTimecode(sec: number | null | undefined, withTenths = false): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '00:00'
  if (!withTenths) {
    const totalSec = Math.floor(sec)
    const mins = Math.floor(totalSec / 60)
    const remSec = totalSec % 60
    return `${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`
  }
  const totalTenths = Math.round(sec * 10)
  const tenths = totalTenths % 10
  const totalSec = Math.floor(totalTenths / 10)
  const mins = Math.floor(totalSec / 60)
  const remSec = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}.${tenths}`
}

export function formatDurationHuman(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return '—'
  const total = Math.round(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`
  return `${s}s`
}

export function formatElapsedFromIso(
  createdAtIso: string | null | undefined,
  updatedAtIso?: string | null,
  isRunning = false,
): string {
  if (!createdAtIso) return '—'
  const start = Date.parse(createdAtIso)
  if (!Number.isFinite(start)) return '—'
  const end = isRunning ? Date.now() : updatedAtIso ? Date.parse(updatedAtIso) : Date.now()
  if (!Number.isFinite(end) || end <= start) return '< 1m'
  const sec = Math.floor((end - start) / 1000)
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} min`
  const hrs = Math.floor(min / 60)
  const remMin = min % 60
  if (hrs < 24) return `${hrs}h ${remMin}m`
  const days = Math.floor(hrs / 24)
  return `${days}d ${hrs % 24}h`
}

export function formatUsd(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd)) return 'Desconhecido'
  return `US$ ${usd.toFixed(2)}`
}

export function formatCredits(credits: number | null | undefined): string {
  if (credits == null || !Number.isFinite(credits)) return '—'
  return `${Math.round(credits)} créd.`
}

export function extractBpmFromText(...texts: Array<string | null | undefined>): number | null {
  for (const raw of texts) {
    if (!raw) continue
    const match = raw.match(/\b(\d{2,3})\s*bpm\b/i)
    if (match) {
      const n = Number(match[1])
      if (n >= 40 && n <= 240) return n
    }
  }
  return null
}

export type StoryboardPlanningStepId =
  | 'waiting_references'
  | 'organizing_references'
  | 'storyboard_musical_analysis'
  | 'dividing_scenes'
  | 'storyboard_editorial_architecture'
  | 'building_coverage'
  | 'storyboard_prompts'
  | 'storyboard_validation'
  | 'finalizing_storyboard'

export type StoryboardPlanningStepStatus = 'done' | 'active' | 'pending'

export interface StoryboardPlanningStepViewModel {
  id: StoryboardPlanningStepId
  label: string
  status: StoryboardPlanningStepStatus
}

export interface StoryboardPlanningCounter {
  key: 'references' | 'scenes' | 'prompts'
  done: number
  total: number
  label: string
}

export interface StoryboardPlanningViewModel {
  mode: 'planning' | 'waiting_references' | 'failed' | 'idle'
  currentStepId: StoryboardPlanningStepId | null
  currentStepLabel: string
  detailMessage: string
  /** Porcentagem real (0–100) ou null quando deve usar barra indeterminada. */
  percent: number | null
  indeterminate: boolean
  isReferenceBatchRunning: boolean
  showTopBanner: boolean
  replaceEmptyState: boolean
  steps: StoryboardPlanningStepViewModel[]
  counters: StoryboardPlanningCounter[]
  activeSpecialists: string[]
  errorMessage: string | null
}

export const STORYBOARD_PLANNING_STEPS: ReadonlyArray<{
  id: StoryboardPlanningStepId
  label: string
}> = [
  { id: 'waiting_references', label: 'Aguardando referências visuais mínimas' },
  { id: 'organizing_references', label: 'Organizando referências aprovadas' },
  { id: 'storyboard_musical_analysis', label: 'Analisando estrutura musical' },
  { id: 'dividing_scenes', label: 'Dividindo a música em cenas' },
  {
    id: 'storyboard_editorial_architecture',
    label: 'Classificando cenas vocais, instrumentais e narrativas',
  },
  { id: 'building_coverage', label: 'Montando cobertura completa' },
  { id: 'storyboard_prompts', label: 'Gerando prompts sincronizados' },
  { id: 'storyboard_validation', label: 'Validando continuidade e consistência' },
  { id: 'finalizing_storyboard', label: 'Finalizando storyboard' },
]

const ACTIVE_PLANNING_STEP_IDS = new Set<StoryboardPlanningStepId>([
  'organizing_references',
  'storyboard_musical_analysis',
  'dividing_scenes',
  'storyboard_editorial_architecture',
  'building_coverage',
  'storyboard_prompts',
  'storyboard_validation',
  'finalizing_storyboard',
])

function isActivePlanningStage(
  stage: StoryboardPlanningStage | undefined,
): stage is Exclude<StoryboardPlanningStepId, 'waiting_references'> {
  return Boolean(stage && ACTIVE_PLANNING_STEP_IDS.has(stage as StoryboardPlanningStepId))
}

export function buildStoryboardPlanningViewModel(
  snapshot: AiStudioIpcWorkspaceSnapshot,
  planningBusy = false,
): StoryboardPlanningViewModel {
  const progress = snapshot.storyboardPlanning ?? null
  const graphNodes = Object.values(snapshot.dependencyGraph?.graph.nodes ?? {})
  const generatableRefs = graphNodes.filter((n) => isRequiredInitialReferenceNode(n))
  const liveApprovedRefs = generatableRefs.filter((n) => n.status === 'approved').length
  const liveTotalRefs = generatableRefs.length
  const hasScenes = snapshot.storyboardScenes.length > 0
  const isRefBatchRunning = snapshot.referenceBatch?.status === 'running'

  const isPlanning = Boolean(planningBusy || progress?.active)
  const isFailed = !isPlanning && progress?.stage === 'failed'

  const totalReferences = Math.max(liveTotalRefs, progress?.totalReferencesCount ?? 0)
  const approvedReferences =
    liveTotalRefs > 0
      ? liveApprovedRefs
      : Math.min(totalReferences, progress?.approvedReferencesCount ?? 0)

  const totalScenes = isPlanning
    ? Math.max(0, progress?.totalScenesCount ?? 0)
    : Math.max(progress?.totalScenesCount ?? 0, snapshot.storyboardScenes.length)
  const plannedScenes = isPlanning
    ? Math.min(totalScenes, Math.max(0, progress?.plannedScenesCount ?? 0))
    : Math.max(progress?.plannedScenesCount ?? 0, snapshot.storyboardScenes.length)

  const persistedPromptsCount = snapshot.storyboardScenes.filter((sc) =>
    Boolean(sc.flowPrompt?.trim()),
  ).length
  const totalPrompts = isPlanning
    ? Math.max(0, progress?.totalPromptsCount ?? 0)
    : Math.max(progress?.totalPromptsCount ?? 0, snapshot.storyboardScenes.length)
  const generatedPrompts = isPlanning
    ? Math.min(totalPrompts, Math.max(0, progress?.generatedPromptsCount ?? 0))
    : Math.max(progress?.generatedPromptsCount ?? 0, persistedPromptsCount)

  const isWaitingReferences =
    !isPlanning &&
    !isFailed &&
    !hasScenes &&
    (progress?.stage === 'waiting_references' ||
      isRefBatchRunning ||
      (totalReferences > 0 && approvedReferences < totalReferences) ||
      (totalReferences === 0 &&
        (snapshot.run.productionState === 'analyzing' ||
          snapshot.run.productionState === 'planning' ||
          snapshot.run.productionState === 'reference_review')))

  const mode: StoryboardPlanningViewModel['mode'] = isPlanning
    ? 'planning'
    : isFailed
      ? 'failed'
      : isWaitingReferences
        ? 'waiting_references'
        : 'idle'

  const currentStepId: StoryboardPlanningStepId | null =
    mode === 'planning'
      ? isActivePlanningStage(progress?.stage)
        ? progress!.stage
        : progress?.stage === 'waiting_references'
          ? 'waiting_references'
          : 'organizing_references'
      : mode === 'waiting_references'
        ? 'waiting_references'
        : null

  const includeWaitingStep =
    mode === 'waiting_references' || currentStepId === 'waiting_references'

  const applicableDefs = STORYBOARD_PLANNING_STEPS.filter(
    (step) => includeWaitingStep || step.id !== 'waiting_references',
  )

  const currentStepIndex = currentStepId
    ? applicableDefs.findIndex((s) => s.id === currentStepId)
    : -1

  const steps: StoryboardPlanningStepViewModel[] =
    mode === 'planning' || mode === 'waiting_references'
      ? applicableDefs.map((step, idx) => ({
          id: step.id,
          label: step.label,
          status:
            currentStepIndex < 0
              ? 'pending'
              : idx < currentStepIndex
                ? 'done'
                : idx === currentStepIndex
                  ? 'active'
                  : 'pending',
        }))
      : []

  const currentStepDef =
    currentStepId != null
      ? STORYBOARD_PLANNING_STEPS.find((s) => s.id === currentStepId) ?? null
      : null

  let percent: number | null = null
  if (mode === 'waiting_references') {
    if (totalReferences > 0) {
      percent = Math.max(0, Math.min(100, Math.round((approvedReferences / totalReferences) * 100)))
    }
  } else if (mode === 'planning') {
    if (
      progress?.hasReliablePercent === true &&
      typeof progress.realPercent === 'number' &&
      Number.isFinite(progress.realPercent)
    ) {
      percent = Math.max(0, Math.min(100, Math.round(progress.realPercent)))
    } else if (
      currentStepId === 'storyboard_editorial_architecture' &&
      plannedScenes > 0 &&
      totalScenes > 0
    ) {
      percent = Math.max(0, Math.min(100, Math.round((plannedScenes / totalScenes) * 100)))
    } else if (
      currentStepId === 'storyboard_prompts' &&
      generatedPrompts > 0 &&
      totalPrompts > 0
    ) {
      percent = Math.max(0, Math.min(100, Math.round((generatedPrompts / totalPrompts) * 100)))
    }
  }

  const indeterminate = (mode === 'planning' || mode === 'waiting_references') && percent === null

  const counters: StoryboardPlanningCounter[] = []
  if (totalReferences > 0) {
    counters.push({
      key: 'references',
      done: approvedReferences,
      total: totalReferences,
      label: `${approvedReferences} de ${totalReferences} referências aprovadas`,
    })
  }
  if (totalScenes > 0) {
    counters.push({
      key: 'scenes',
      done: plannedScenes,
      total: totalScenes,
      label: `${plannedScenes} de ${totalScenes} cenas planejadas`,
    })
  }
  if (totalPrompts > 0) {
    counters.push({
      key: 'prompts',
      done: generatedPrompts,
      total: totalPrompts,
      label: `${generatedPrompts} de ${totalPrompts} prompts gerados`,
    })
  }

  const detailMessage =
    mode === 'failed'
      ? progress?.stageLabel || 'Ocorreu uma falha durante o planejamento do storyboard.'
      : mode === 'waiting_references'
        ? isRefBatchRunning
          ? totalReferences > 0
            ? `Gerando e validando referências visuais automaticamente (${approvedReferences} de ${totalReferences} aprovadas). O storyboard iniciará assim que concluírem.`
            : 'Gerando referências visuais mínimas antes de iniciar o storyboard.'
          : totalReferences > 0
            ? `${approvedReferences} de ${totalReferences} referências aprovadas. Aprove as referências pendentes para liberar o planejamento completo do storyboard.`
            : 'Aguardando conclusão da direção de arte e criação das referências visuais mínimas.'
        : mode === 'planning'
          ? progress?.stageLabel ||
            currentStepDef?.label ||
            'Processando o planejamento completo do storyboard...'
          : ''

  return {
    mode,
    currentStepId,
    currentStepLabel: currentStepDef?.label ?? (mode === 'failed' ? 'Falha no planejamento' : ''),
    detailMessage,
    percent,
    indeterminate,
    isReferenceBatchRunning: isRefBatchRunning,
    showTopBanner:
      mode === 'planning' ||
      (mode === 'waiting_references' && isRefBatchRunning) ||
      mode === 'failed',
    replaceEmptyState: mode === 'planning' || mode === 'waiting_references' || mode === 'failed',
    steps,
    counters,
    activeSpecialists: mode === 'planning' ? progress?.activeSpecialists ?? [] : [],
    errorMessage: mode === 'failed' ? progress?.errorMessage ?? null : null,
  }
}

export type HubSortMode = 'created_asc' | 'created_desc' | 'name' | 'progress' | 'duration'

export const DEFAULT_HUB_SORT_MODE: HubSortMode = 'created_asc'

export const HUB_SORT_OPTIONS: ReadonlyArray<{ id: HubSortMode; label: string }> = [
  { id: 'created_asc', label: 'Criação (mais antigo → mais novo)' },
  { id: 'created_desc', label: 'Criação (mais novo → mais antigo)' },
  { id: 'name', label: 'Nome (A–Z)' },
  { id: 'progress', label: 'Maior progresso' },
  { id: 'duration', label: 'Duração da música' },
]

const HUB_SORT_STORAGE_KEY = 'atlas.aiStudio.hubSortMode.v1'
const VALID_HUB_SORT_MODES = new Set<HubSortMode>([
  'created_asc',
  'created_desc',
  'name',
  'progress',
  'duration',
])

export function loadHubSortMode(): HubSortMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return DEFAULT_HUB_SORT_MODE
    }
    const raw = window.localStorage.getItem(HUB_SORT_STORAGE_KEY)
    if (raw && VALID_HUB_SORT_MODES.has(raw as HubSortMode)) {
      return raw as HubSortMode
    }
    return DEFAULT_HUB_SORT_MODE
  } catch {
    return DEFAULT_HUB_SORT_MODE
  }
}

export function saveHubSortMode(mode: HubSortMode): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage && VALID_HUB_SORT_MODES.has(mode)) {
      window.localStorage.setItem(HUB_SORT_STORAGE_KEY, mode)
    }
  } catch {
    /* ignora falha de armazenamento local */
  }
}

export function compareHubRunsByCreatedAtAsc(
  a: Pick<AiStudioIpcRunSummary, 'run'>,
  b: Pick<AiStudioIpcRunSummary, 'run'>,
): number {
  const ta = Date.parse(a.run.createdAt)
  const tb = Date.parse(b.run.createdAt)
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
    return ta - tb
  }
  const isoCmp = a.run.createdAt.localeCompare(b.run.createdAt)
  if (isoCmp !== 0) return isoCmp
  return a.run.id.localeCompare(b.run.id)
}

/**
 * Ordenação estável da Central de Produções:
 * - Padrão permanente (`created_asc`): ordem cronológica de criação (mais antigo -> mais novo),
 *   usando estritamente `createdAt` + tie-breaker determinístico `run.id`, nunca `updatedAt` ou atividade recente.
 * - Outras ordenações são aplicadas apenas quando explicitamente selecionadas pelo usuário.
 */
export function sortHubRuns(
  runs: readonly AiStudioIpcRunSummary[],
  sortMode: HubSortMode = DEFAULT_HUB_SORT_MODE,
  getProgressPct?: (item: AiStudioIpcRunSummary) => number,
): AiStudioIpcRunSummary[] {
  const resolvePct = getProgressPct ?? ((item: AiStudioIpcRunSummary) => item.progress?.overallPercent ?? 0)
  return [...runs].sort((a, b) => {
    switch (sortMode) {
      case 'created_desc':
        return compareHubRunsByCreatedAtAsc(b, a)
      case 'name': {
        const nameCmp = a.projectName.localeCompare(b.projectName, 'pt-BR')
        return nameCmp !== 0 ? nameCmp : compareHubRunsByCreatedAtAsc(a, b)
      }
      case 'progress': {
        const pctCmp = resolvePct(b) - resolvePct(a)
        return pctCmp !== 0 ? pctCmp : compareHubRunsByCreatedAtAsc(a, b)
      }
      case 'duration': {
        const durCmp = (b.trackDurationSec ?? 0) - (a.trackDurationSec ?? 0)
        return durCmp !== 0 ? durCmp : compareHubRunsByCreatedAtAsc(a, b)
      }
      case 'created_asc':
      default:
        return compareHubRunsByCreatedAtAsc(a, b)
    }
  })
}

/** Serialização memoizada por objeto: o valor anterior só é serializado uma vez entre atualizações. */
const serializedSnapshotValueCache = new WeakMap<object, string>()

function serializeSnapshotValue(value: unknown): string | null {
  if (value === null || typeof value !== 'object') {
    try {
      return JSON.stringify(value) ?? 'undefined'
    } catch {
      return null
    }
  }
  const cached = serializedSnapshotValueCache.get(value)
  if (cached !== undefined) return cached
  try {
    const serialized = JSON.stringify(value)
    serializedSnapshotValueCache.set(value, serialized)
    return serialized
  } catch {
    return null
  }
}

function snapshotValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  const sa = serializeSnapshotValue(a)
  return sa !== null && sa === serializeSnapshotValue(b)
}

/**
 * Compartilhamento estrutural do snapshot da produção aberta.
 * O polling silencioso (a cada 6 s e a cada evento) devolve sempre um objeto novo pelo IPC;
 * sem isto, toda a área de trabalho do AI Studio re-renderizava mesmo sem mudança alguma.
 * Mantém a referência de cada campo de topo que não mudou e devolve `prev` quando nada mudou.
 */
export function mergeWorkspaceSnapshotPreservingUnchanged(
  prev: AiStudioIpcWorkspaceSnapshot | null,
  next: AiStudioIpcWorkspaceSnapshot,
): AiStudioIpcWorkspaceSnapshot {
  if (!prev || prev === next || prev.run.id !== next.run.id) return next
  const prevRecord = prev as unknown as Record<string, unknown>
  const nextRecord = next as unknown as Record<string, unknown>
  const merged: Record<string, unknown> = {}
  let changed = Object.keys(prevRecord).length !== Object.keys(nextRecord).length
  for (const key of Object.keys(nextRecord)) {
    const prevValue = prevRecord[key]
    const nextValue = nextRecord[key]
    if (key in prevRecord && snapshotValuesEqual(prevValue, nextValue)) {
      merged[key] = prevValue
    } else {
      merged[key] = nextValue
      changed = true
    }
  }
  return changed ? (merged as unknown as AiStudioIpcWorkspaceSnapshot) : prev
}

/**
 * Preserva a referência dos cards inalterados durante atualizações periódicas da Central,
 * permitindo que apenas o card modificado re-renderize sem reorganizar nem piscar a grade.
 */
export function mergeHubDataPreservingUnchangedRuns(
  prev: AiStudioIpcHubData | null,
  next: AiStudioIpcHubData,
): AiStudioIpcHubData {
  if (!prev) return next
  const prevById = new Map<string, AiStudioIpcRunSummary>()
  for (const r of prev.runs) {
    prevById.set(r.run.id, r)
  }
  let anyRunChanged = prev.runs.length !== next.runs.length
  const mergedRuns = next.runs.map((nextRun, idx) => {
    const prevRun = prevById.get(nextRun.run.id)
    if (prevRun) {
      if (prev.runs[idx]?.run.id !== nextRun.run.id) {
        anyRunChanged = true
      }
      try {
        if (JSON.stringify(prevRun) === JSON.stringify(nextRun)) {
          return prevRun
        }
      } catch {
        /* fallback para novo objeto */
      }
    }
    anyRunChanged = true
    return nextRun
  })

  if (!anyRunChanged && prev.runs.length === mergedRuns.length) {
    // Nada mudou na Central: mantém o mesmo objeto e evita re-render da grade inteira.
    if (snapshotValuesEqual({ ...prev, runs: null }, { ...next, runs: null })) return prev
    return {
      ...next,
      runs: prev.runs,
    }
  }
  return {
    ...next,
    runs: mergedRuns,
  }
}

export function fileBasename(filePath: string | null | undefined): string {
  if (!filePath) return ''
  const parts = filePath.split(/[\\/]/)
  return parts[parts.length - 1] || filePath
}

export function fileDirname(filePath: string | null | undefined): string {
  const raw = String(filePath ?? '').trim()
  if (!raw) return ''
  let cleaned = raw
  while (cleaned.length > 1 && /[\\/]$/.test(cleaned)) {
    if (/^[A-Za-z]:[\\/]$/.test(cleaned)) break
    if (/^\\\\[^\\/]+[\\/][^\\/]+[\\/]$/.test(cleaned)) break
    cleaned = cleaned.slice(0, -1)
  }
  const lastSlash = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'))
  if (lastSlash < 0) return ''
  if (lastSlash === 0) return cleaned[0]!
  const prefix = cleaned.slice(0, lastSlash)
  if (/^[A-Za-z]:$/.test(prefix)) {
    return `${prefix}${cleaned[lastSlash]}`
  }
  if (/^\\\\[^\\/]+$/.test(prefix)) {
    return cleaned
  }
  return prefix
}

export function normalizePathForCompare(filePath: string | null | undefined): string {
  const raw = String(filePath ?? '').trim()
  if (!raw) return ''
  let norm = raw.replace(/\\/g, '/')
  while (norm.length > 1 && norm.endsWith('/')) {
    if (/^[A-Za-z]:\/$/.test(norm)) break
    norm = norm.slice(0, -1)
  }
  if (/^[A-Za-z]:\//.test(norm) || /^[A-Za-z]:$/.test(norm)) {
    return norm.toLowerCase()
  }
  return norm
}

export interface NewProductionDestinationState {
  effectiveFolderPath: string
  audioFolderPath: string
  source: 'audio_folder' | 'custom' | 'existing_project' | 'atlas_default'
  isCustomized: boolean
  canRestoreAudioFolder: boolean
}

export function resolveNewProductionDestinationState(input: {
  audioFilePath?: string | null
  projectFolderPath?: string | null
  isFolderCustomized: boolean
  existingProjectFolderPath?: string | null
}): NewProductionDestinationState {
  const audioFolderPath = fileDirname(input.audioFilePath)
  const customOrExplicit = String(input.projectFolderPath ?? '').trim()
  const existingFolder = String(input.existingProjectFolderPath ?? '').trim()

  if (input.isFolderCustomized && customOrExplicit) {
    return {
      effectiveFolderPath: customOrExplicit,
      audioFolderPath,
      source: 'custom',
      isCustomized: true,
      canRestoreAudioFolder: Boolean(audioFolderPath),
    }
  }

  if (existingFolder) {
    return {
      effectiveFolderPath: existingFolder,
      audioFolderPath,
      source: 'existing_project',
      isCustomized: false,
      canRestoreAudioFolder: false,
    }
  }

  if (audioFolderPath) {
    return {
      effectiveFolderPath: audioFolderPath,
      audioFolderPath,
      source: 'audio_folder',
      isCustomized: false,
      canRestoreAudioFolder: false,
    }
  }

  if (customOrExplicit) {
    return {
      effectiveFolderPath: customOrExplicit,
      audioFolderPath: '',
      source: 'custom',
      isCustomized: true,
      canRestoreAudioFolder: false,
    }
  }

  return {
    effectiveFolderPath: '',
    audioFolderPath: '',
    source: 'atlas_default',
    isCustomized: false,
    canRestoreAudioFolder: false,
  }
}

export const HUB_NO_CHANNEL_GROUP_ID = '__sem_cantor__'

export interface HubChannelGroup {
  id: string
  name: string
  runs: AiStudioIpcRunSummary[]
  totalCount: number
  inProgressCount: number
  queuedCount: number
  pausedCount: number
  needsReviewCount: number
  completedCount: number
  errorCount: number
  hasActiveWork: boolean
  totalCredits: number
  totalRunpodUsd: number
  latestUpdatedAt: string
}

/**
 * Agrupa produções do Hub Clipe com IA por canal/cantor (mesma convenção do Editor),
 * mantendo ordem alfabética pt-BR e posicionando "Sem cantor" sempre por último.
 */
export function groupHubRunsByChannel(
  runs: readonly AiStudioIpcRunSummary[],
  artists: ReadonlyArray<{ id: string; name: string }> = [],
): HubChannelGroup[] {
  const artistNames = new Map<string, string>()
  for (const artist of artists) {
    const id = artist.id?.trim()
    const name = artist.name?.trim()
    if (id && name) artistNames.set(id, name)
  }

  const map = new Map<string, HubChannelGroup>()
  for (const item of runs) {
    const rawChannelId = item.run.channelId?.trim() || ''
    const groupId = rawChannelId || HUB_NO_CHANNEL_GROUP_ID
    const resolvedName =
      groupId === HUB_NO_CHANNEL_GROUP_ID
        ? 'Sem cantor'
        : item.artistName?.trim() || artistNames.get(groupId) || 'Cantor'

    const bucket = classifyHubRunBucket(item)
    const active =
      (item.activeOperations?.length ?? 0) > 0 ||
      item.activeJobsCount > 0 ||
      bucket === 'in_progress'
    const credits = item.consumption?.flowCreditsConsumed ?? 0
    const usd = item.consumption?.runpodUsdConsumed ?? 0
    const updatedAt = item.run.updatedAt || item.run.createdAt || ''

    let group = map.get(groupId)
    if (!group) {
      group = {
        id: groupId,
        name: resolvedName,
        runs: [],
        totalCount: 0,
        inProgressCount: 0,
        queuedCount: 0,
        pausedCount: 0,
        needsReviewCount: 0,
        completedCount: 0,
        errorCount: 0,
        hasActiveWork: false,
        totalCredits: 0,
        totalRunpodUsd: 0,
        latestUpdatedAt: updatedAt,
      }
      map.set(groupId, group)
    } else if (group.name === 'Cantor' && resolvedName !== 'Cantor') {
      group.name = resolvedName
    }

    group.runs.push(item)
    group.totalCount += 1
    if (bucket === 'in_progress') group.inProgressCount += 1
    else if (bucket === 'queued') group.queuedCount += 1
    else if (bucket === 'paused') group.pausedCount += 1
    else if (bucket === 'needs_review') group.needsReviewCount += 1
    else if (bucket === 'completed') group.completedCount += 1
    else if (bucket === 'error') group.errorCount += 1
    if (active) group.hasActiveWork = true
    group.totalCredits += credits
    group.totalRunpodUsd += usd
    if (updatedAt > group.latestUpdatedAt) {
      group.latestUpdatedAt = updatedAt
    }
  }

  return [...map.values()].sort((a, b) => {
    if (a.id === HUB_NO_CHANNEL_GROUP_ID) return 1
    if (b.id === HUB_NO_CHANNEL_GROUP_ID) return -1
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })
  })
}

/**
 * Performances sendo geradas de verdade agora: há lote ComfyUI rodando/na fila E ele está vivo no Atlas.
 * Um lote só marcado como rodando (sobrou de antes de reiniciar, ou travou) não bloqueia os botões de gerar.
 */
export function isComfyGenerationBusy(
  snapshot: Pick<AiStudioIpcWorkspaceSnapshot, 'comfySceneBatch' | 'comfyGenerationAlive'>,
): boolean {
  const status = snapshot.comfySceneBatch?.status
  return (status === 'running' || status === 'queued') && snapshot.comfyGenerationAlive === true
}

/** Texto do aviso de lote: 1 cena por vez (link do usuário) ou até N simultâneas (RunPod). */
export function describeComfyConcurrency(maxConcurrency: number | null | undefined): string {
  const n = typeof maxConcurrency === 'number' && maxConcurrency > 0 ? maxConcurrency : 3
  return n === 1 ? '1 cena por vez' : `até ${n} gerações simultâneas`
}
