import type {
  AiStudioIpcAsyncJob,
  AiStudioIpcCreateRunInput,
  AiStudioIpcRunSummary,
  AiStudioIpcStoryboardScene,
  AiStudioIpcWorkspaceSnapshot,
  ArtistIdentitySummaryCard,
  SceneFrameBatchItemState,
} from '@shared/aiStudio/ipcTypes'
import {
  evaluateSceneFrameLtx25Eligibility,
  type SceneFrameLtx25Eligibility,
} from '@shared/aiStudio/sceneFrameQcGate'
import {
  resolveProductionLtxPreset,
  type LtxOperationalPresetId,
} from '@shared/aiStudio/ltxVersionCatalog'

export function formatLtxPresetShortLabel(preset?: string | null): string {
  const resolved = resolveProductionLtxPreset(preset)
  return resolved === 'ltx-2.3-hq-a' ? 'LTX-2.3 HQ-A' : 'LTX-2.3 Original'
}

export function formatLtxPresetFullLabel(preset?: string | null): string {
  const resolved = resolveProductionLtxPreset(preset)
  return resolved === 'ltx-2.3-hq-a'
    ? 'LTX-2.3 High Quality HQ-A (1600×896)'
    : 'LTX-2.3 Original (1280×704)'
}
import {
  engineForStoryboardCategory,
  resolveStoryboardSceneCategory,
  type StoryboardSceneCategory,
  type StoryboardVideoEngine,
} from '@shared/aiStudio/storyboardEngine'
import type {
  AiStudioAutonomyLevel,
  AiStudioGenerationReferenceAuditRecord,
  AiStudioProductionFormat,
  AiStudioProductionState,
  AiStudioSceneAssetRecord,
} from '@shared/aiStudio/types'
import type { VisualReferenceDependencyNode } from '@shared/aiStudio/visualDependencyEngine'
import type { StudioTone } from './studioDesign'

export type StudioModuleId =
  | 'overview'
  | 'music'
  | 'direction'
  | 'references'
  | 'storyboard'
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
  aiOrchestrator: 'antigravity' | 'codex'
  imageModel: string
  brollModel: string
  flowModality: 'auto' | 'free_only' | 'allow_paid'
  flowDownloadQuality: 'original' | '1080p' | '4k'
  lipsyncWorkflowPreset: LtxOperationalPresetId
  comfyScenePercent: number
  useNetworkVolume: boolean
  autoTemporaryPod: boolean
  preferredGpuId: string
  autonomyLevel: AiStudioAutonomyLevel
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
  aiOrchestrator: 'antigravity',
  imageModel: 'Nano Banana Pro',
  brollModel: '',
  flowModality: 'auto',
  flowDownloadQuality: 'original',
  lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
  comfyScenePercent: 80,
  useNetworkVolume: true,
  autoTemporaryPod: false,
  preferredGpuId: '',
  autonomyLevel: 'concept_and_refs',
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
    return {
      ...DEFAULT_CREATION_PREFERENCES,
      ...parsed,
      lipsyncWorkflowPreset: resolveProductionLtxPreset(parsed.lipsyncWorkflowPreset),
      stageOptions: {
        ...DEFAULT_CREATION_PREFERENCES.stageOptions,
        ...(parsed.stageOptions ?? {}),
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
    const enabled: string[] = []
    if (input.stageOptions.fullBand) enabled.push('banda completa')
    if (input.stageOptions.singerMovement) enabled.push('movimentação natural do cantor')
    if (input.stageOptions.audience) enabled.push('plateia presente')
    if (input.stageOptions.multicam) enabled.push('direção multicâmera')
    if (input.stageOptions.stageLighting) enabled.push('iluminação de palco elaborada')
    if (input.stageOptions.cinematicIntro) enabled.push('introdução cinematográfica')
    if (enabled.length > 0) {
      lines.push(`Elementos de direção desejados: ${enabled.join(', ')}.`)
    }
    if (!input.stageOptions.audience) {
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
  presentationStyle: ArtisticDirectionPresetOption['id']
  editorialFormat: EditorialFormatChoice
  stageOptions: StageDirectionOptions
  customNotes: string
  aspectRatio: '16:9' | '9:16'
  imageModel: string
  brollModel: string
  lipsyncWorkflowPreset?: LtxOperationalPresetId
  comfyScenePercent?: number
  flowModality?: 'auto' | 'free_only' | 'allow_paid'
  flowDownloadQuality?: 'original' | '1080p' | '4k'
  useNetworkVolume?: boolean
  autoTemporaryPod?: boolean
  preferredGpuId?: string | null
  autonomyLevel: AiStudioAutonomyLevel
}): AiStudioIpcCreateRunInput {
  const direction = buildArtisticDirectionBrief({
    presentationStyle: input.presentationStyle,
    editorialFormat: input.editorialFormat,
    stageOptions: input.stageOptions,
    customNotes: input.customNotes,
  })
  const comfyPct =
    typeof input.comfyScenePercent === 'number' && Number.isFinite(input.comfyScenePercent)
      ? Math.max(0, Math.min(100, Math.round(input.comfyScenePercent)))
      : 80
  const brollPct = 100 - comfyPct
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
    imageModel: input.imageModel.trim() || undefined,
    brollModel: input.brollModel.trim() || undefined,
    projectFolderPath: input.projectFolderPath?.trim() || null,
    requestedComfyScenePercent: comfyPct,
    requestedBrollScenePercent: brollPct,
    productionConfig: {
      presentationStyle: input.presentationStyle,
      editorialFormat: input.editorialFormat,
      flowModality: input.flowModality ?? 'auto',
      flowDownloadQuality: input.flowDownloadQuality ?? 'original',
      useNetworkVolume: input.useNetworkVolume ?? true,
      autoTemporaryPod: input.autoTemporaryPod ?? false,
      preferredGpuId: input.preferredGpuId?.trim() || null,
    },
  }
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
      return { label: 'Concluída e exportada', shortLabel: 'Concluída', tone: 'success', stageOrder: 10 }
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
      return 'Modo Guiado'
    case 'concept_and_refs':
      return 'Guiado nas aprovações'
    case 'autonomous_bounded':
      return 'Modo Autônomo'
    default:
      return 'Modo Guiado'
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

export function classifyHubRunBucket(
  summary: AiStudioIpcRunSummary,
): Exclude<HubStatusBucket, 'all'> {
  const st = summary.run.productionState
  if (st === 'failed' || Boolean(summary.run.errorMessage)) return 'error'
  if (st === 'paused') return 'paused'
  if (st === 'exported') return 'completed'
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

export function translateLiveActivity(snapshot: AiStudioIpcWorkspaceSnapshot): LiveActivitySummary {
  const batch = snapshot.referenceBatch
  const nodes = Object.values(snapshot.dependencyGraph?.graph.nodes ?? {})
  const generatableRefs = nodes.filter(
    (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
  )
  const approvedRefs = generatableRefs.filter((n) => n.status === 'approved').length

  // 1. Active Storyboard planning
  if (snapshot.storyboardPlanning?.active) {
    const stageMap: Record<string, string> = {
      storyboard_musical_analysis: 'Analisando a estrutura musical e os pontos ideais de corte.',
      storyboard_editorial_architecture: 'Estruturando a sequência cinematográfica e os planos de câmera.',
      storyboard_prompts: 'Redigindo prompts de imagem e movimento sincronizados com as referências.',
      storyboard_validation: 'Validando continuidade temporal, cobertura integral e enquadramentos.',
    }
    return {
      headline: stageMap[snapshot.storyboardPlanning.stage] ?? 'Planejando o storyboard cinematográfico da música.',
      detail: `${snapshot.storyboardPlanning.progressPercent}% concluído.`,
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
      batch.currentPhase === 'qc_reviewing'
        ? `A IA está verificando a identidade visual e a continuidade de "${refTitle}".`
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

    if (activeJob.targetRefId) {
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
      return {
        headline: sceneCode
          ? `Gerando o frame inicial da cena ${sceneCode}.`
          : 'Gerando frame inicial de cena no Google Flow.',
        detail: `${translateJobStatus(activeJob.status).label} · ${activeJob.progressPercent}%`,
        isActive: true,
        tone: 'active',
        nextActionLabel: 'Acompanhar produção',
        targetModule: 'production',
      }
    }
    if (activeJob.toolName.includes('lipsync') || activeJob.toolName.includes('comfy')) {
      const cat = scene ? resolveStoryboardSceneCategory(scene) : 'VOCAL_PERFORMANCE'
      return {
        headline: sceneCode
          ? cat === 'INSTRUMENTAL_PERFORMANCE'
            ? `Renderizando a performance instrumental da cena ${sceneCode} no ComfyUI.`
            : `Renderizando a performance vocal da cena ${sceneCode} no ComfyUI.`
          : 'Renderizando performance musical no ComfyUI LTX-2.3.',
        detail: `${translateJobStatus(activeJob.status).label} · ${activeJob.progressPercent}%`,
        isActive: true,
        tone: 'active',
        nextActionLabel: 'Acompanhar produção',
        targetModule: 'production',
      }
    }
    if (activeJob.toolName.includes('video') || activeJob.toolName.includes('broll')) {
      return {
        headline: sceneCode
          ? `Gerando o vídeo B-roll da cena ${sceneCode} no Google Flow.`
          : 'Gerando vídeo B-roll narrativo no Google Flow.',
        detail: `${translateJobStatus(activeJob.status).label} · ${activeJob.progressPercent}%`,
        isActive: true,
        tone: 'active',
        nextActionLabel: 'Acompanhar produção',
        targetModule: 'production',
      }
    }
  }

  // 4. Paused / Error states
  if (snapshot.run.productionState === 'paused') {
    return {
      headline: 'Produção pausada pelo usuário.',
      detail: 'Os arquivos e o progresso foram preservados. Você pode retomar a qualquer momento.',
      isActive: false,
      tone: 'warning',
      nextActionLabel: 'Abrir central de produção',
      targetModule: 'production',
    }
  }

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
    hasTrack && ((snapshot.track?.cuts.length ?? 0) > 0 || (snapshot.track?.captions.length ?? 0) > 0),
  )
  const musicPercent = hasAnalysis ? 100 : hasTrack ? 40 : 0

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
  const generatableRefs = nodes.filter(
    (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
  )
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

  const framesDoneCount = sceneVms.filter((s) => Boolean(s.latestFrame)).length
  const framesApprovedOrClean = sceneVms.filter(
    (s) => Boolean(s.latestFrame) && s.frameStatus !== 'rejected',
  ).length
  const framesPercent =
    totalScenesCount > 0 ? Math.round((framesApprovedOrClean / totalScenesCount) * 100) : 0

  const vocalScenes = sceneVms.filter((s) => s.category === 'VOCAL_PERFORMANCE')
  const vocalVideosDone = vocalScenes.filter((s) => Boolean(s.latestVideo)).length
  const vocalPercent =
    vocalScenes.length > 0 ? Math.round((vocalVideosDone / vocalScenes.length) * 100) : totalScenesCount > 0 ? 100 : 0

  const bandScenes = sceneVms.filter((s) => s.category === 'INSTRUMENTAL_PERFORMANCE')
  const bandVideosDone = bandScenes.filter((s) => Boolean(s.latestVideo)).length
  const bandPercent =
    bandScenes.length > 0 ? Math.round((bandVideosDone / bandScenes.length) * 100) : totalScenesCount > 0 ? 100 : 0

  const brollScenes = sceneVms.filter((s) => s.category === 'NARRATIVE_BROLL')
  const brollVideosDone = brollScenes.filter((s) => Boolean(s.latestVideo)).length
  const brollPercent =
    brollScenes.length > 0 ? Math.round((brollVideosDone / brollScenes.length) * 100) : totalScenesCount > 0 ? 100 : 0

  const videosDoneCount = vocalVideosDone + bandVideosDone + brollVideosDone

  const qcItemsTotal = totalGeneratableRefsCount + framesDoneCount + videosDoneCount
  const qcRejectedCount =
    generatableRefs.filter((n) => n.status === 'rejected' || n.status === 'revision_required').length +
    sceneVms.filter((s) => s.frameStatus === 'rejected' || s.videoStatus === 'rejected').length
  const qcApprovedCount =
    approvedRefsCount +
    sceneVms.filter((s) => s.frameStatus === 'approved' || s.frameEligibility.qcDecision === 'approved').length +
    sceneVms.filter((s) => s.videoStatus === 'approved').length
  const qcPercent =
    qcItemsTotal > 0 ? Math.min(100, Math.round((qcApprovedCount / qcItemsTotal) * 100)) : 0

  const editingDone = Boolean(snapshot.editorProject)
  const editingPercent = editingDone ? 100 : 0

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
      status: musicPercent >= 100 ? 'done' : snapshot.run.productionState === 'analyzing' ? 'in_progress' : 'pending',
      detail: hasAnalysis
        ? `${snapshot.track?.cuts.length ?? 0} cortes · ${snapshot.track?.captions.length ?? 0} linhas`
        : hasTrack
          ? 'Áudio importado'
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
        totalScenesCount > 0 && framesApprovedOrClean === totalScenesCount
          ? 'done'
          : activeFrameJob
            ? 'in_progress'
            : framesDoneCount > 0 && framesApprovedOrClean < framesDoneCount
              ? 'warning'
              : 'pending',
      detail:
        totalScenesCount > 0
          ? `${framesApprovedOrClean}/${totalScenesCount} prontos`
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
      status: editingDone ? 'done' : snapshot.run.productionState === 'editing' ? 'in_progress' : 'pending',
      detail: snapshot.editorProject
        ? `Timeline v${snapshot.editorProject.version} (${snapshot.editorProject.clipCount} clipes)`
        : 'Timeline não montada',
    },
    {
      id: 'export',
      label: 'Exportação',
      moduleId: 'export',
      percent: exportPercent,
      status: exportDone ? 'done' : 'pending',
      detail: exportAssets.length > 0 ? `${exportAssets.length} arquivo${exportAssets.length > 1 ? 's' : ''} gerado${exportAssets.length > 1 ? 's' : ''}` : 'Aguardando render final',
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
  const overallPercent = Math.round(weightedSum / 100)

  // Reliable ETA only when active reference or scene frame batch has measurable throughput
  let etaSeconds: number | null = null
  const batch = snapshot.referenceBatch
  const frameBatch = snapshot.sceneFrameBatch
  if (
    frameBatch &&
    frameBatch.status === 'running' &&
    frameBatch.imagesGeneratedInBatch > 0 &&
    frameBatch.pendingCount > 0 &&
    frameBatch.elapsedMs > 5000
  ) {
    const avgMsPerItem = frameBatch.elapsedMs / frameBatch.imagesGeneratedInBatch
    etaSeconds = Math.round((avgMsPerItem * frameBatch.pendingCount) / 1000)
  } else if (
    batch &&
    batch.status === 'running' &&
    batch.completedCount > 0 &&
    batch.pendingCount > 0 &&
    batch.elapsedMs > 5000
  ) {
    const avgMsPerItem = batch.elapsedMs / batch.completedCount
    etaSeconds = Math.round((avgMsPerItem * batch.pendingCount) / 1000)
  }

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

export function translateReferenceStatus(
  node: VisualReferenceDependencyNode,
): { label: string; tone: StudioTone } {
  switch (node.status) {
    case 'permanent_registered':
      return { label: 'Identidade oficial', tone: 'info' }
    case 'approved':
      return {
        label: node.approvalSource === 'autonomous_ai_qc' ? 'Aprovada (QC IA)' : 'Aprovada',
        tone: 'success',
      }
    case 'generated_pending_human_review':
      return { label: 'Aguardando revisão', tone: 'warning' }
    case 'revision_required':
      return { label: 'Revisão solicitada', tone: 'warning' }
    case 'rejected':
      return { label: 'Rejeitada', tone: 'danger' }
    case 'planned':
    default:
      return { label: 'Planejada', tone: 'neutral' }
  }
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

/**
 * Traduz o estado exato do vídeo B-roll (Frame B-roll → QC → Vídeo B-roll):
 * Vídeo aguardando frame aprovado · Vídeo pronto para gerar · Gerando vídeo B-roll ·
 * Vídeo concluído · Vídeo com erro · Vídeo pausado aguardando intervenção
 */
export function resolveSceneVideoStatusUi(
  vm: StudioSceneViewModel,
  batchItem?: SceneFrameBatchItemState | null,
  autoChainBroll = true,
): SceneCardStatusDisplay | null {
  if (vm.category !== 'NARRATIVE_BROLL') {
    if (vm.videoStatus === 'missing') return null
    if (vm.videoStatus === 'running') return { label: 'Gerando vídeo', tone: 'active', pulsing: true }
    if (vm.videoStatus === 'approved' || vm.videoStatus === 'pending') {
      return { label: 'Vídeo concluído', tone: 'success' }
    }
    if (vm.videoStatus === 'rejected' || vm.videoStatus === 'error') {
      return { label: 'Vídeo com erro', tone: 'danger' }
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

  if (batchItem?.videoDownloadStatus === 'downloading') {
    return {
      label: 'Baixando vídeo B-roll',
      tone: 'active',
      pulsing: true,
      bannerText: 'Baixando e validando MP4',
    }
  }

  if (vm.videoStatus === 'running' || batchItem?.videoStatus === 'generating') {
    return {
      label: 'Gerando vídeo B-roll',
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
    const latestFrame = frameVersions[0] ?? null
    const latestVideo = videoVersions[0] ?? null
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
    // 1. Approved or clean scene frame
    const goodFrame = snapshot.sceneAssets.find(
      (a) => a.assetRole === 'frame_image' && a.approvalStatus !== 'rejected' && Boolean(a.localPath),
    )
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

export function fileBasename(filePath: string | null | undefined): string {
  if (!filePath) return ''
  const parts = filePath.split(/[\\/]/)
  return parts[parts.length - 1] || filePath
}
