import type { FlowMusicTiming } from './flowMusic'
import { cleanPromptForFlow, extractPromptTags, normalizeFlowTagName } from './flowStudio'
import { looksLikeNumberedSceneList } from './scenePromptImport'
import { parseNumberedSceneTexts } from './songLyrics'

export type AtlasFlowTab =
  | 'projects'
  | 'images'
  | 'videos'
  | 'references'
  | 'downloads'
  | 'library'
  | 'trash'

export type FlowVideoBatchMode = 'direct_video' | 'image_then_animate' | 'mixed' | 'image_only'
export type FlowVideoSceneMode = 'direct_video' | 'image_then_animate' | 'image_only'
export type FlowSceneSurface = 'images' | 'videos'

export function flowSceneMatchesSurface(mode: FlowVideoSceneMode, surface: FlowSceneSurface): boolean {
  return surface === 'images' ? mode === 'image_only' : mode !== 'image_only'
}

/** Uma cena de imagem avulsa não é uma cena B-roll, mesmo no mesmo lote. */
export function flowSurfaceScenes<T extends { mode: FlowVideoSceneMode }>(scenes: readonly T[], surface: FlowSceneSurface): T[] {
  return scenes.filter(scene => flowSceneMatchesSurface(scene.mode, surface))
}
export type FlowVideoApprovalPolicy = 'manual' | 'auto_first_valid'
export type FlowVideoBatchWaitPolicy = 'wait_batch' | 'continue_others'

export type FlowVideoSceneStatus =
  | 'draft'
  | 'queued'
  | 'generating_image'
  | 'waiting_image_approval'
  | 'generating_video'
  | 'completed'
  | 'failed'
  | 'paused'
  | 'cancelled'

export type FlowVideoFilter =
  | 'all'
  | 'pending'
  | 'generating'
  | 'waiting_approval'
  | 'completed'
  | 'failed'

export type FlowVideoBatchRunState =
  | 'idle'
  | 'running'
  | 'paused'
  | 'waiting_approval'
  | 'completed'
  | 'failed'

export type FlowProviderKind = 'mcp_stdio' | 'mcp_local' | 'local_http' | 'mock'
export type FlowProviderId = 'flowpilot' | 'atlas_flow' | 'mcp' | 'mock'

export type FlowPilotProjectSummary = {
  id: string
  title: string
  url: string
  updatedAt?: string
}

export type FlowPilotCreditsSummary = {
  monthTotal: number
  maxCreditsPerJob: number
  monthlyCreditLimit: number
  remaining: number
  planName?: string | null
  plan?: string | null
  tier?: string | null
  benefits?: string[]
  flowBalance?: {
    credits: number
    readAt: string
  } | null
}

export type FlowPilotDoctorReport = {
  chromeRunning: boolean
  connected: boolean
  signedIn: boolean
  profileDir?: string | null
  planName?: string | null
  plan?: string | null
  tier?: string | null
  benefits?: string[]
  message: string
  acceptUploadRights?: boolean
  flowpilotVersion?: string | null
}

export type FlowPilotSelftestReport = {
  passed: boolean
  /** `true` quando o FlowPilot recusou `/selftest` com HTTP 409 `job_running` por já existir um job ativo no navegador (não indica incompatibilidade DOM). */
  busyWithRunningJob?: boolean
  /** `true` quando `/selftest` sofreu erro transitório de comunicação ou timeout (não indica mudança nos seletores DOM). */
  transientError?: boolean
  checks: Array<{
    name: string
    passed: boolean
    detail?: string
  }>
  message?: string
}

export type FlowPilotMediaItem = {
  mediaId: string
  id?: string
  type: 'image' | 'video'
  title?: string
  prompt?: string
  createdAt?: string
  thumbnailUrl?: string
}

export type FlowProjectGridTelemetry = {
  inProgressCount: number
  failedTileCount: number
  failedMessages: string[]
  videoTileCount: number
  checkedAt: string
}

export type FlowProjectMediaInspection = {
  projectId: string
  projectName?: string
  media: FlowPilotMediaItem[]
  reachedEnd: boolean
  queued: boolean
  gridState: FlowProjectGridTelemetry | null
}

export type FlowProviderModelOption = {
  id: string
  label: string
  supportsImage?: boolean
  supportsVideo?: boolean
  supportsDirectVideo?: boolean
  supportsImageToVideo?: boolean
  supportsReferenceImages?: boolean
  durations?: number[]
  aspectRatios?: string[]
  resolutions?: string[]
  maxImageVariants?: number
  credits?: number | Record<string, number>
  audio?: boolean
  /** `true` quando descoberto ao vivo em `GET /models` do provedor (não fallback estático). */
  discoveredFromProvider?: boolean
}

export const GOOGLE_FLOW_FALLBACK_IMAGE_MODELS: FlowProviderModelOption[] = [
  {
    id: 'Nano Banana 3',
    label: 'Nano Banana 3',
    supportsImage: true,
    supportsReferenceImages: true,
    aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
    maxImageVariants: 4,
    discoveredFromProvider: false,
  },
  {
    id: 'Nano Banana 2.1',
    label: 'Nano Banana 2.1',
    supportsImage: true,
    supportsReferenceImages: true,
    aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
    maxImageVariants: 4,
    discoveredFromProvider: false,
  },
  {
    id: 'Nano Banana 2 Lite',
    label: 'Nano Banana 2 Lite',
    supportsImage: true,
    supportsReferenceImages: true,
    aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
    maxImageVariants: 4,
    discoveredFromProvider: false,
  },
  {
    id: 'Nano Banana 2',
    label: 'Nano Banana 2',
    supportsImage: true,
    supportsReferenceImages: true,
    aspectRatios: ['16:9', '9:16', '1:1'],
    maxImageVariants: 4,
    discoveredFromProvider: false,
  },
  {
    id: 'Imagen 4',
    label: 'Imagen 4',
    supportsImage: true,
    supportsReferenceImages: true,
    aspectRatios: ['16:9', '9:16', '1:1'],
    maxImageVariants: 4,
    discoveredFromProvider: false,
  },
]

/** Modelo que anima um frame quando ninguém escolheu: o Veo Lite de menor prioridade, que gasta menos. */
export function defaultFlowAnimationModel<T extends { id: string }>(models: readonly T[]): T | undefined {
  return models.find((m) => /veo 3\.1.*lite.*lower priority/i.test(m.id)) ?? models.find((m) => /veo 3\.1.*lite/i.test(m.id)) ?? models[0]
}

export const GOOGLE_FLOW_FALLBACK_VIDEO_MODELS: FlowProviderModelOption[] = [
  {
    id: 'Omni 1.2 Flash',
    label: 'Omni 1.2 Flash',
    supportsVideo: true,
    supportsDirectVideo: true,
    supportsImageToVideo: true,
    supportsReferenceImages: true,
    durations: [8],
    aspectRatios: ['16:9', '9:16'],
    resolutions: ['720p', '1080p'],
    maxImageVariants: 1,
    audio: false,
    discoveredFromProvider: false,
  },
  {
    id: 'Veo 3.1 - Lite [Lower Priority]',
    label: 'Veo 3.1 - Lite [Lower Priority]',
    supportsVideo: true,
    supportsDirectVideo: true,
    supportsImageToVideo: true,
    supportsReferenceImages: true,
    durations: [4, 6, 8],
    aspectRatios: ['16:9', '9:16'],
    resolutions: ['720p'],
    maxImageVariants: 1,
    audio: true,
    discoveredFromProvider: false,
  },
  {
    id: 'Veo 3.1 - Lite',
    label: 'Veo 3.1 - Lite (com áudio)',
    supportsVideo: true,
    supportsDirectVideo: true,
    supportsImageToVideo: true,
    supportsReferenceImages: true,
    durations: [4, 6, 8],
    aspectRatios: ['16:9', '9:16'],
    resolutions: ['720p'],
    maxImageVariants: 1,
    audio: true,
    discoveredFromProvider: false,
  },
  {
    id: 'Veo 3.1 - Fast',
    label: 'Veo 3.1 - Fast (com áudio)',
    supportsVideo: true,
    supportsDirectVideo: true,
    supportsImageToVideo: true,
    supportsReferenceImages: true,
    durations: [8],
    aspectRatios: ['16:9', '9:16'],
    resolutions: ['720p', '1080p'],
    maxImageVariants: 1,
    audio: true,
    discoveredFromProvider: false,
  },
  {
    id: 'Veo 3.1 - Quality',
    label: 'Veo 3.1 - Quality (com áudio)',
    supportsVideo: true,
    supportsDirectVideo: true,
    supportsImageToVideo: true,
    supportsReferenceImages: true,
    durations: [8],
    aspectRatios: ['16:9', '9:16'],
    resolutions: ['720p', '1080p'],
    maxImageVariants: 1,
    audio: true,
    discoveredFromProvider: false,
  },
  {
    id: 'Veo 2 - Fast',
    label: 'Veo 2 - Fast',
    supportsVideo: true,
    supportsDirectVideo: true,
    supportsImageToVideo: true,
    supportsReferenceImages: true,
    durations: [5, 8],
    aspectRatios: ['16:9', '9:16'],
    resolutions: ['720p'],
    maxImageVariants: 1,
    audio: false,
    discoveredFromProvider: false,
  },
  {
    id: 'Veo 2 - Quality',
    label: 'Veo 2 - Quality',
    supportsVideo: true,
    supportsDirectVideo: true,
    supportsImageToVideo: true,
    supportsReferenceImages: true,
    durations: [5, 8],
    aspectRatios: ['16:9', '9:16'],
    resolutions: ['720p'],
    maxImageVariants: 1,
    audio: false,
    discoveredFromProvider: false,
  },
]

export interface AccountFlowVideoModels {
  /** Modelos de vídeo realmente disponíveis na conta Google Flow conectada (nunca inclui fallback estático). */
  models: FlowProviderModelOption[]
  /** True quando a lista veio da sondagem real do provedor/conta conectada. */
  discoveredLive: boolean
  connected: boolean
  authenticated: boolean
  authHint: string | null
  busyWithRunningJob: boolean
}

export function normalizeFlowVideoModelKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\[\]()]/g, ' ')
    .replace(/[–—-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Localiza um modelo de vídeo dentro dos modelos reais da conta sem trocar modalidade (ex.: Lower Priority ↔ padrão). */
export function findAccountFlowVideoModel<T extends { id: string }>(
  requestedId: string | null | undefined,
  models: readonly T[],
): T | undefined {
  const trimmed = requestedId?.trim()
  if (!trimmed) return undefined
  const exact = models.find((m) => m.id === trimmed)
  if (exact) return exact
  const lower = trimmed.toLowerCase()
  const ci = models.find((m) => m.id.trim().toLowerCase() === lower)
  if (ci) return ci
  const key = normalizeFlowVideoModelKey(trimmed)
  return models.find((m) => normalizeFlowVideoModelKey(m.id) === key)
}

/** Extrai exclusivamente os modelos de vídeo realmente disponíveis na conta Google Flow conectada. */
export function resolveAccountFlowVideoModels(
  caps: FlowProviderCapabilities | null | undefined,
): AccountFlowVideoModels {
  if (!caps) {
    return {
      models: [],
      discoveredLive: false,
      connected: false,
      authenticated: false,
      authHint: null,
      busyWithRunningJob: false,
    }
  }

  const dedupe = (list: readonly FlowProviderModelOption[]): FlowProviderModelOption[] => {
    const seen = new Set<string>()
    const out: FlowProviderModelOption[] = []
    for (const item of list) {
      const id = item.id?.trim()
      if (!id || item.supportsImageToVideo === false || item.supportsVideo === false) continue
      const key = id.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(item)
    }
    return out
  }

  const i2vDiscovered = dedupe(caps.imageToVideo?.discoveredModels ?? [])
  const directDiscovered = dedupe(caps.directVideo?.discoveredModels ?? [])
  const explicitFromModels = dedupe(
    (caps.imageToVideo?.models ?? []).filter((m) => m.discoveredFromProvider === true),
  )
  const providerDeclared =
    caps.connected && caps.authenticated && caps.imageToVideo?.supported
      ? dedupe((caps.imageToVideo?.models ?? []).filter((m) => m.discoveredFromProvider !== false))
      : []

  const models =
    i2vDiscovered.length > 0
      ? i2vDiscovered
      : directDiscovered.length > 0
        ? directDiscovered
        : explicitFromModels.length > 0
          ? explicitFromModels
          : providerDeclared

  return {
    models,
    discoveredLive: models.length > 0,
    connected: Boolean(caps.connected),
    authenticated: Boolean(caps.authenticated),
    authHint: caps.authHint ?? caps.error ?? null,
    busyWithRunningJob: Boolean(caps.busyWithRunningJob),
  }
}

/** Formata apenas dados reais devolvidos pelo FlowPilot (créditos e durações) sem inventar tarifas. */
export function formatFlowVideoModelMeta(model: FlowProviderModelOption): string {
  const parts: string[] = []
  if (typeof model.credits === 'number' && Number.isFinite(model.credits) && model.credits >= 0) {
    parts.push(model.credits === 0 ? '0 créd.' : `${model.credits} créd.`)
  } else if (model.credits && typeof model.credits === 'object') {
    const values = Object.values(model.credits).filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    if (values.length > 0) {
      const min = Math.min(...values)
      const max = Math.max(...values)
      parts.push(min === max ? (min === 0 ? '0 créd.' : `${min} créd.`) : `${min}–${max} créd.`)
    }
  }
  const durations = (model.durations ?? []).filter((d) => Number.isFinite(d) && d > 0).sort((a, b) => a - b)
  if (durations.length === 1) {
    parts.push(`${durations[0]} s`)
  } else if (durations.length > 1) {
    parts.push(`${durations.slice(0, -1).join(', ')} ou ${durations[durations.length - 1]} s`)
  }
  return parts.join(' · ')
}

/**
 * Google Flow (Veo 3.1) só aceita 8s no modo Vídeo direto com referências (Ingredients to Video).
 * Enviar 4s ou 6s junto com `ingredients` faz o compositor do Flow desabilitar o botão
 * "Start generation" (`submit_not_ready`). Texto puro (0 refs) e Frames (`startFrame`)
 * continuam aceitando 4s/6s/8s normalmente.
 */
export function resolveEffectiveFlowDirectVideoDuration(params: {
  mode: 'direct_video' | 'image_to_video' | 'image_then_animate' | 'image_only'
  hasIngredients: boolean
  videoModel?: string | null
  durationSec?: number | null
  availableDurations?: readonly number[] | null
}): number | null {
  const raw =
    typeof params.durationSec === 'number' && Number.isFinite(params.durationSec) && params.durationSec > 0
      ? params.durationSec
      : null
  if (raw === null || params.mode !== 'direct_video' || !params.hasIngredients) return raw
  const model = (params.videoModel ?? '').trim()
  const isVeo31OrDefault = !model || /^veo\s*3\.1\b/i.test(model) || /^veo\s+lite\b/i.test(model)
  if (!isVeo31OrDefault) return raw
  if (raw >= 8) return raw
  const offered = Array.isArray(params.availableDurations) ? params.availableDurations : null
  if (offered && offered.length > 0 && !offered.includes(8)) return raw
  return 8
}

export function mergeUniqueModelOptions(
  primary: readonly FlowProviderModelOption[],
  fallback: readonly FlowProviderModelOption[],
): FlowProviderModelOption[] {
  const seen = new Set<string>()
  const out: FlowProviderModelOption[] = []
  for (const list of [primary, fallback]) {
    for (const item of list) {
      const key = item.id.trim().toLowerCase()
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(item)
    }
  }
  return out
}

export type FlowProviderCapabilities = {
  providerId: string
  providerKind: FlowProviderKind
  providerLabel: string
  isMock: boolean
  connected: boolean
  authenticated: boolean
  authHint: string | null
  supportsCancelJob: boolean
  supportsQueuedCancelOnly?: boolean
  requiresFlowProjectSelection?: boolean
  requiresUploadRightsConsent?: boolean
  acceptUploadRights?: boolean | null
  busyWithRunningJob?: boolean
  chromeRunning?: boolean
  profileDir?: string | null
  flowPilotVersion?: string | null
  flowProjects?: FlowPilotProjectSummary[]
  credits?: FlowPilotCreditsSummary | null
  maxConcurrency: number
  /**
   * Máximo de gerações de imagem simultâneas no MESMO projeto Flow (ex.: 4–5 via correlação 1:1 no hook do FlowPilot).
   * Omitido ou 1 => gerações do mesmo projeto seguem estritamente em série (fail-closed).
   */
  sameProjectImageConcurrency?: number
  /** Confirmed same-project video capacity; absent on older hooks means one. */
  sameProjectVideoConcurrency?: number
  /** `true` quando o hook do FlowPilot expõe `POST /media/edit` (reparo cirúrgico in-place de imagem gerada). */
  supportsImageEdit?: boolean
  maxReferenceImages: number
  maxReferenceSizeBytes: number
  supportedReferenceMimeTypes: string[]
  supportsPriority: boolean
  priorities: Array<'normal' | 'high'>
  directVideo: {
    supported: boolean
    supportsReferenceImages: boolean
    models: FlowProviderModelOption[]
    /** Somente modelos de vídeo efetivamente descobertos ao vivo em `GET /models` (sem fallbacks). */
    discoveredModels?: FlowProviderModelOption[]
    durations: number[]
    aspectRatios: string[]
    resolutions: string[]
  }
  image: {
    supported: boolean
    supportsReferenceImages: boolean
    models: FlowProviderModelOption[]
    /** Somente os modelos efetivamente descobertos ao vivo em `GET /models` do provedor (sem fallbacks estáticos). */
    discoveredModels?: FlowProviderModelOption[]
    aspectRatios: string[]
    maxVariants: number
  }
  imageToVideo: {
    supported: boolean
    models: FlowProviderModelOption[]
    /** Somente modelos image-to-video efetivamente descobertos ao vivo em `GET /models` (sem fallbacks). */
    discoveredModels?: FlowProviderModelOption[]
    durations: number[]
    aspectRatios: string[]
    resolutions: string[]
  }
  discoveredAt: string
  error?: string | null
}

export type FlowProviderConfigSummary = {
  activeProviderId: FlowProviderId
  mcpCommand: string
  mcpArgs: string[]
  localHttpUrl: string
  flowpilotHttpUrl: string
  hasToken: boolean
  tokenHint: string | null
  tokenSource: 'saved' | 'flowpilot_file' | 'none'
  flowpilotTokenPath: string
  autoStartFlowPilot: boolean
  flowpilotInstallDir: string | null
  flowpilotDetectedDir: string | null
  flowpilotInstalled: boolean
}

export type FlowPilotStartResult = {
  started: boolean
  alreadyRunning: boolean
  installDir: string | null
  logPath: string | null
  config: FlowProviderConfigSummary
  capabilities: FlowProviderCapabilities
  error?: string
}

export type FlowPilotLoginResult = {
  launched: boolean
  profileDir: string | null
  message: string
}

export type FlowImageRefType =
  | 'cantor'
  | 'banda'
  | 'cenario'
  | 'microfone'
  | 'personagem'
  | 'objeto'
  | 'imagem_aprovada'
  | 'outro'

export type FlowImageApprovalStatus = 'approved' | 'pending' | 'rejected'

export type FlowImageSourceOrigin =
  | 'flow_tag'
  | 'flow_scene_output'
  | 'lipsync_ref'
  | 'project_folder'
  | 'video_generated'

export type FlowProjectImageItem = {
  id: string
  projectId: string
  name: string
  tagKey: string | null
  type: FlowImageRefType
  origin: FlowImageSourceOrigin
  localPath: string
  exists: boolean
  approvalStatus: FlowImageApprovalStatus
  reusable: boolean
  sceneNumber: number | null
  fileHash: string | null
  fileSize: number | null
  mimeType: string | null
  uploadRightsConsented?: boolean
  createdAt: string
  updatedAt: string
}

export type FlowRefSnapshot = {
  id: string
  name: string
  type: FlowImageRefType
  origin: FlowImageSourceOrigin
  localPath: string
  fileHash: string | null
  approvalStatus: FlowImageApprovalStatus
  reusable: boolean
  uploadRightsConsented?: boolean
  missingFromSource?: boolean
}

export type FlowRefScopeOverride = {
  /** Exact selection, including zero references; never inherits tags or batch defaults. */
  selectionMode?: 'exact'
  /** Editor resolved and authorized every ID before queueing; do not re-expand tags. */
  editorReferenceLock?: boolean
  editorStartFrameSnapshot?: FlowRefSnapshot
  /** Common references deliberately scoped to video scenes, not standalone images. */
  videoOnly?: boolean
  includeIds: string[]
  excludeIds: string[]
  snapshots?: Record<string, FlowRefSnapshot>
}

export type FlowEffectiveReference = {
  item: FlowRefSnapshot
  sourceScope: 'project' | 'batch' | 'scene' | 'prompt_tag'
  availableOnDisk: boolean
}

export type FlowVideoDownloadQuality = 'original' | '1080p' | '4k'

export const FLOW_VIDEO_DOWNLOAD_QUALITY_META: Record<
  FlowVideoDownloadQuality,
  {
    label: string
    shortLabel: string
    resolutionHint: string
    upscaleCreditsEstimate: number
    requiresExplicitUpscaleAuthorization: boolean
  }
> = {
  original: {
    label: '720p Original (Econômico · 0 cr. de upscale)',
    shortLabel: '720p Original',
    resolutionHint: '720p',
    upscaleCreditsEstimate: 0,
    requiresExplicitUpscaleAuthorization: false,
  },
  '1080p': {
    label: '1080p Upscale (+20 cr. estimados — exige autorização)',
    shortLabel: '1080p (+20 cr.)',
    resolutionHint: '1080p',
    upscaleCreditsEstimate: 20,
    requiresExplicitUpscaleAuthorization: true,
  },
  '4k': {
    label: '4K Upscale (+50 cr. reais no Google Flow — exige autorização)',
    shortLabel: '4K (+50 cr.)',
    resolutionHint: '4K',
    upscaleCreditsEstimate: 50,
    requiresExplicitUpscaleAuthorization: true,
  },
}

export type FlowVideoGenerationSettings = {
  musicTiming?: FlowMusicTiming
  imageModel: string | null
  videoModel: string | null
  durationSec: number | null
  aspectRatio: string | null
  resolution: string | null
  /** Qualidade de download/upscale enviada ao FlowPilot (`original` = 720p econômico, 0 cr. de upscale). */
  videoDownloadQuality?: FlowVideoDownloadQuality | null
  imageVariants: number
  priority: 'normal' | 'high' | null
  maxCreditsPerJob?: number | null
}

export type FlowVideoAssetKind = 'generated_image' | 'animated_video' | 'direct_video'

export type FlowVideoAsset = {
  id: string
  projectId: string
  batchId: string
  sceneId: string
  jobId: string | null
  kind: FlowVideoAssetKind
  version: number
  filePath: string
  mimeType: string
  fileSize: number | null
  isMock: boolean
  approvalStatus: FlowImageApprovalStatus
  sourceImageAssetId: string | null
  metadata: Record<string, unknown>
  createdAt: string
}

export type FlowVideoJobStep = 'image' | 'video'

export type FlowVideoJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'reconciliation_required'

export type FlowVideoJob = {
  id: string
  batchId: string
  sceneId: string
  projectId: string
  step: FlowVideoJobStep
  status: FlowVideoJobStatus
  idempotencyKey: string
  providerId: string
  isMock: boolean
  externalJobId: string | null
  refsSnapshot: FlowRefSnapshot[]
  errorMessage: string | null
  reconciliationRequired: boolean
  createdAt: string
  updatedAt: string
  finishedAt: string | null
}

export type FlowVideoScenePipelineStage =
  | 'queued'
  | 'submitting_to_flow'
  | 'queued_in_flow'
  | 'generating_in_flow'
  | 'completed_in_flow'
  | 'downloading'
  | 'saved_in_atlas'
  | 'evaluating_quality'
  | 'approved'
  | 'rejected'
  | 'reconciling'
  | 'paused'
  | 'failed'

export type FlowVideoScene = {
  id: string
  batchId: string
  projectId: string
  sceneNumber: number
  sortOrder: number
  mode: FlowVideoSceneMode
  imagePrompt: string
  motionPrompt: string
  videoPrompt: string
  status: FlowVideoSceneStatus
  /** Estágio intermediário em tempo real na cadeia Flow → download → Atlas. */
  pipelineStage?: FlowVideoScenePipelineStage | null
  useApprovedImageId: string | null
  selectedImageAssetId: string | null
  selectedVideoAssetId: string | null
  refOverrides: FlowRefScopeOverride
  settings: FlowVideoGenerationSettings
  activeJobId: string | null
  errorMessage: string | null
  assets: FlowVideoAsset[]
  jobs: FlowVideoJob[]
  createdAt: string
  updatedAt: string
}

export type FlowVideoBatchFlowProjectMode = 'unspecified' | 'existing' | 'create_new' | 'automatic' | 'automatic_review'

/** Creation-only receipt; never authorizes a paid image/video job. */
export type FlowProjectProvisionReceipt =
  | { status: 'linked'; id: string; title: string }
  | { status: 'pending' | 'review'; reason: string }

export type FlowVideoBatch = {
  id: string
  projectId: string
  title: string
  mode: FlowVideoBatchMode
  approvalPolicy: FlowVideoApprovalPolicy
  batchWaitPolicy: FlowVideoBatchWaitPolicy
  concurrency: number
  providerId: string
  flowProjectMode?: FlowVideoBatchFlowProjectMode
  flowProjectId?: string | null
  flowProjectTitle?: string | null
  batchRefOverrides: FlowRefScopeOverride
  defaultSettings: FlowVideoGenerationSettings
  status: FlowVideoBatchRunState
  /** Por que o lote está parado ou esperando (só na sessão atual). */
  notice?: string | null
  scenes: FlowVideoScene[]
  createdAt: string
  updatedAt: string
}

export type FlowTrashedAssetItem = {
  asset: FlowVideoAsset
  sceneNumber: number
  batchTitle: string
  deletedAt: string
}

export type FlowTrashedSceneItem = {
  scene: FlowVideoScene
  batchTitle: string
  deletedAt: string
}

export type FlowProjectCardSummary = {
  projectId: string
  name: string
  workspace: 'music' | 'flow'
  flowStatus: 'active' | 'paused'
  channelName: string | null
  projectFolderPath: string | null
  folderExists: boolean
  coverImagePath: string | null
  coverDataUrl: string | null
  sceneCount: number
  imageCount: number
  videoCount: number
  activeBatchStatus: FlowVideoBatchRunState | null
  flowProjectMode: FlowVideoBatchFlowProjectMode
  flowProjectId: string | null
  flowProjectTitle: string | null
  createdAt: string
  updatedAt: string
}

export type FlowVideoWorkspaceSnapshot = {
  projectId: string
  projectName: string
  projectFolderPath: string | null
  flowStatus: 'active' | 'paused'
  images: FlowProjectImageItem[]
  batches: FlowVideoBatch[]
  activeBatch: FlowVideoBatch | null
  trashedScenes?: FlowTrashedSceneItem[]
  trashedAssets?: FlowTrashedAssetItem[]
  capabilities: FlowProviderCapabilities
  providerConfig: FlowProviderConfigSummary
  updatedAt: string
}

export type FlowBatchImportEntry = {
  musicTiming?: FlowMusicTiming
  refOverrides?: FlowRefScopeOverride
  sceneNumber: number
  mode?: FlowVideoSceneMode
  imagePrompt?: string
  motionPrompt?: string
  videoPrompt?: string
  durationSec?: number | null
  aspectRatio?: string | null
}

export const EMPTY_REF_OVERRIDE: FlowRefScopeOverride = {
  includeIds: [],
  excludeIds: [],
  snapshots: {},
}

export const DEFAULT_VIDEO_GENERATION_SETTINGS: FlowVideoGenerationSettings = {
  imageModel: null,
  videoModel: null,
  durationSec: null,
  aspectRatio: '16:9',
  resolution: null,
  imageVariants: 1,
  priority: 'normal',
  maxCreditsPerJob: null,
}

export function inferRefTypeFromText(raw: string | null | undefined): FlowImageRefType {
  const norm = normalizeFlowTagName(raw ?? '')
  if (norm === 'cantor' || norm === 'singer' || norm === 'vocalista') return 'cantor'
  if (norm === 'banda' || norm === 'band') return 'banda'
  if (norm === 'cenario' || norm === 'palco' || norm === 'scenario' || norm === 'backdrop') return 'cenario'
  if (norm === 'microfone' || norm === 'mic' || norm === 'microphone') return 'microfone'
  if (norm.includes('personagem') || norm.includes('character')) return 'personagem'
  if (norm.includes('objeto') || norm.includes('violao') || norm.includes('guitarra')) return 'objeto'
  return 'outro'
}

export function toRefSnapshot(item: FlowProjectImageItem): FlowRefSnapshot {
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    origin: item.origin,
    localPath: item.localPath,
    fileHash: item.fileHash,
    approvalStatus: item.approvalStatus,
    reusable: item.reusable,
    uploadRightsConsented: Boolean(item.uploadRightsConsented),
  }
}

export function isAutoEligibleReference(item: Pick<FlowProjectImageItem, 'approvalStatus' | 'reusable'>): boolean {
  return item.approvalStatus !== 'rejected' && (item.approvalStatus === 'approved' || item.reusable)
}

/**
 * Resolve referências com precedência estrita: Cena > Lote > Projeto.
 * - Projeto: apenas itens aprovados ou marcados como reutilizáveis entram automaticamente
 *   (a menos que incluídos explicitamente no escopo).
 * - Atalhos no prompt ([cantor], [banda], [cenario], [microfone]) puxam referências
 *   aprovadas/reutilizáveis da aba Images quando não excluídas explicitamente.
 * - Preserva snapshot lógico caso um item seja removido da aba Images depois.
 */
export function resolveScopedReferences(input: {
  projectImages: readonly FlowProjectImageItem[]
  projectGlobalIds?: readonly string[]
  batchOverride?: FlowRefScopeOverride | null
  sceneOverride?: FlowRefScopeOverride | null
  promptTexts?: readonly string[]
  /** Video prompts without tags are normally text-only. */
  inheritProjectTags?: boolean
  /** Explicit prompt tags still request ingredients in direct video. */
  includePromptTagsWithExact?: boolean
}): {
  effective: FlowEffectiveReference[]
  inheritedExcludedIds: string[]
  promptTagMatches: string[]
  unresolvedPromptTags: string[]
} {
  const byId = new Map(input.projectImages.map((img) => [img.id, img]))
  const batchOverride = input.batchOverride ?? EMPTY_REF_OVERRIDE
  const sceneOverride = input.sceneOverride ?? EMPTY_REF_OVERRIDE

  const exactScene = sceneOverride.selectionMode === 'exact'
  const exactBatch = batchOverride.selectionMode === 'exact'
  const batchExcludes = new Set(batchOverride.excludeIds)
  const sceneExcludes = new Set(sceneOverride.excludeIds)

  const snapshots = new Map<string, FlowRefSnapshot>()
  for (const [id, snap] of Object.entries(batchOverride.snapshots ?? {})) {
    snapshots.set(id, snap)
  }
  for (const [id, snap] of Object.entries(sceneOverride.snapshots ?? {})) {
    snapshots.set(id, snap)
  }

  const orderedIds: string[] = []
  const sourceById = new Map<string, FlowEffectiveReference['sourceScope']>()

  const addCandidate = (id: string, scope: FlowEffectiveReference['sourceScope']) => {
    if (!id) return
    if (!orderedIds.includes(id)) orderedIds.push(id)
    sourceById.set(id, scope)
  }

  const mentionedTags = new Set<string>()
  for (const text of input.promptTexts ?? []) {
    for (const tag of extractPromptTags(text)) {
      mentionedTags.add(tag)
    }
  }

  // 1) Escopo Projeto:
  // - Se `projectGlobalIds` explícitos forem informados, aplica-os como globais do projeto.
  // - Se o prompt já cita tags ([cantor], [banda]...) ou a cena/lote anexou referências explícitas,
  //   não despeja todas as demais tags do projeto automaticamente (evita enviar 3 refs quando só pediu [cantor]).
  const hasExplicitTargeting =
    mentionedTags.size > 0 ||
    batchOverride.includeIds.length > 0 ||
    sceneOverride.includeIds.length > 0
  const projectDefaults =
    exactScene || exactBatch || input.inheritProjectTags === false
      ? []
      : input.projectGlobalIds && input.projectGlobalIds.length > 0
      ? input.projectGlobalIds
      : hasExplicitTargeting
        ? []
        : input.projectImages
          .filter((img) => img.origin === 'flow_tag' && isAutoEligibleReference(img))
          .map((img) => img.id)

  for (const id of projectDefaults) {
    const item = byId.get(id)
    if (!item || !isAutoEligibleReference(item)) continue
    if (batchExcludes.has(id) || sceneExcludes.has(id)) continue
    addCandidate(id, 'project')
  }

  // 2) Escopo Lote (sobrescreve Projeto)
  for (const id of exactScene ? [] : batchOverride.includeIds) {
    if (sceneExcludes.has(id)) continue
    addCandidate(id, 'batch')
  }

  // 3) Atalhos [tag] no prompt (somente aprovadas/reutilizáveis, sem placeholder textual virar upload)
  const promptTagMatches: string[] = []
  const unresolvedPromptTags: string[] = []

  for (const tagKey of (exactScene || exactBatch) && !input.includePromptTagsWithExact ? [] : mentionedTags) {
    const matching = input.projectImages.filter(
      (img) =>
        isAutoEligibleReference(img) &&
        (img.tagKey === tagKey || normalizeFlowTagName(img.name) === tagKey || img.type === tagKey),
    )
    if (matching.length === 0) {
      unresolvedPromptTags.push(tagKey)
      continue
    }
    promptTagMatches.push(tagKey)
    for (const img of matching) {
      if (batchExcludes.has(img.id) || sceneExcludes.has(img.id)) continue
      addCandidate(img.id, 'prompt_tag')
    }
  }

  // 4) Escopo Cena (sobrescreve Lote e Projeto)
  for (const id of sceneOverride.includeIds) {
    addCandidate(id, 'scene')
  }

  const effective: FlowEffectiveReference[] = []
  const seenPaths = new Set<string>()
  for (const id of orderedIds) {
    const live = byId.get(id)
    const snapshot = live ? toRefSnapshot(live) : snapshots.get(id)
    if (!snapshot) continue
    const pathKey = snapshot.localPath.trim().toLowerCase()
    if (pathKey && seenPaths.has(pathKey)) continue
    if (pathKey) seenPaths.add(pathKey)

    effective.push({
      item: live ? snapshot : { ...snapshot, missingFromSource: true },
      sourceScope: sourceById.get(id) ?? 'scene',
      availableOnDisk: live ? live.exists : false,
    })
  }

  const inheritedExcludedIds = [...new Set([...batchOverride.excludeIds, ...sceneOverride.excludeIds])]

  return {
    effective,
    inheritedExcludedIds,
    promptTagMatches,
    unresolvedPromptTags,
  }
}

/** Resolve the actual inputs for the selected scene mode. Direct video never falls
 * back to the entire project's tag catalog when the prompt has no tags. */
export function resolveVideoSceneReferences(input: {
  projectImages: readonly FlowProjectImageItem[]
  batchOverride?: FlowRefScopeOverride | null
  scene: Pick<FlowVideoScene, 'mode' | 'imagePrompt' | 'videoPrompt' | 'refOverrides'>
}) {
  const { scene, projectImages, batchOverride } = input
  return resolveScopedReferences({
    projectImages,
    batchOverride: batchOverride?.videoOnly && scene.mode === 'image_only' ? EMPTY_REF_OVERRIDE : batchOverride,
    sceneOverride: scene.refOverrides,
    inheritProjectTags: scene.mode !== 'direct_video',
    includePromptTagsWithExact: scene.mode === 'direct_video' && !scene.refOverrides.editorReferenceLock,
    promptTexts: [scene.mode === 'direct_video' ? scene.videoPrompt : scene.imagePrompt],
  })
}

/** Revalidate the editor's exact selection just before submission, including after queue waits/restarts. */
export function validateLockedEditorReferences(scene: Pick<FlowVideoScene, 'refOverrides' | 'useApprovedImageId'>, images: readonly FlowProjectImageItem[]): string | null {
  const lock = scene.refOverrides
  if (!lock.editorReferenceLock) return null
  const ids = lock.includeIds
  const valid = (id: string, snap: FlowRefSnapshot | undefined) => {
    const live = images.find(r => r.id === id)
    return Boolean(live && snap && live.exists && live.approvalStatus === 'approved' && live.reusable &&
      live.uploadRightsConsented === true && live.fileHash === snap.fileHash && live.localPath === snap.localPath)
  }
  if (ids.some(id => !valid(id, lock.snapshots?.[id])) ||
      (scene.useApprovedImageId && !valid(scene.useApprovedImageId, lock.editorStartFrameSnapshot)) ||
      (lock.editorStartFrameSnapshot && scene.useApprovedImageId !== lock.editorStartFrameSnapshot.id))
    return 'Uma referência do plano do Editor foi alterada, removida ou perdeu autorização. Revise o plano antes de gerar.'
  return null
}

export function createExactReferenceSelection(items: readonly FlowProjectImageItem[]): FlowRefScopeOverride {
  return {
    selectionMode: 'exact',
    includeIds: [...new Set(items.map(item => item.id))],
    excludeIds: [],
    snapshots: Object.fromEntries(items.map(item => [item.id, toRefSnapshot(item)])),
  }
}

export function cleanFlowVideoPrompt(prompt: string, tagAliases: Readonly<Record<string, string>> = {}): string {
  return cleanPromptForFlow(prompt, tagAliases)
}

export type FlowSceneValidationIssue = {
  severity: 'error' | 'warning'
  code: string
  message: string
}

export function validateSceneBeforeSubmit(input: {
  scene: Pick<
    FlowVideoScene,
    'sceneNumber' | 'mode' | 'imagePrompt' | 'motionPrompt' | 'videoPrompt' | 'useApprovedImageId' | 'settings'
  > & { refOverrides?: FlowRefScopeOverride }
  effectiveRefs: readonly FlowEffectiveReference[]
  approvedImagesById: ReadonlyMap<string, FlowProjectImageItem>
  capabilities: FlowProviderCapabilities
}): FlowSceneValidationIssue[] {
  const issues: FlowSceneValidationIssue[] = []
  const { scene, effectiveRefs, approvedImagesById, capabilities } = input

  if (!capabilities.connected) {
    issues.push({
      severity: 'error',
      code: 'provider_disconnected',
      message: capabilities.error || 'Provedor Flow não conectado. Configure o MCP/HTTP local ou ative o Modo Simulado.',
    })
  }

  if (scene.mode === 'image_only') {
    if (!capabilities.image.supported) {
      issues.push({
        severity: 'error',
        code: 'image_generation_unsupported',
        message: 'O provedor ativo não suporta geração de imagens.',
      })
    }
    if (!scene.imagePrompt.trim()) {
      issues.push({
        severity: 'error',
        code: 'empty_image_prompt',
        message: 'Informe o prompt da imagem para gerar.',
      })
    }
    if (effectiveRefs.length > 0 && !capabilities.image.supportsReferenceImages) {
      issues.push({
        severity: 'error',
        code: 'refs_unsupported_image',
        message: 'O provedor/modelo atual não aceita imagens de referência para geração de imagens.',
      })
    }
  } else if (scene.mode === 'direct_video') {
    if (!capabilities.directVideo.supported) {
      issues.push({
        severity: 'error',
        code: 'direct_video_unsupported',
        message: 'O provedor ativo não suporta geração de vídeo direto por prompt.',
      })
    }
    if (!scene.videoPrompt.trim()) {
      issues.push({
        severity: 'error',
        code: 'empty_video_prompt',
        message: 'Informe o prompt de vídeo para esta cena.',
      })
    }
    if (effectiveRefs.length > 0 && !capabilities.directVideo.supportsReferenceImages) {
      issues.push({
        severity: 'error',
        code: 'refs_unsupported_direct_video',
        message:
          'Este provedor/modelo não aceita imagens de referência no modo Vídeo Direto. Remova as referências ou mude para Imagem + Animar.',
      })
    }
  } else {
    const usingApproved = Boolean(scene.useApprovedImageId)
    if (usingApproved) {
      const img = approvedImagesById.get(scene.useApprovedImageId!)
      if (!img || !img.exists || img.approvalStatus !== 'approved') {
        issues.push({
          severity: 'error',
          code: 'approved_image_unavailable',
          message: 'A imagem aprovada selecionada não está mais disponível ou aprovada na aba Images.',
        })
      }
      if ((scene.refOverrides?.includeIds?.length ?? 0) > 0) {
        issues.push({
          severity: 'error',
          code: 'startframe_with_ingredients_forbidden',
          message:
            'No modo Animar Imagem Aprovada (startFrame), não misture referências extras (ingredients) no mesmo envio.',
        })
      }
    } else {
      if (!capabilities.image.supported) {
        issues.push({
          severity: 'error',
          code: 'image_generation_unsupported',
          message: 'O provedor ativo não suporta geração de imagens na etapa 1.',
        })
      }
      if (!scene.imagePrompt.trim()) {
        issues.push({
          severity: 'error',
          code: 'empty_image_prompt',
          message: 'Informe o prompt da imagem (ou selecione uma imagem já aprovada da aba Images).',
        })
      }
    }
    if (!capabilities.imageToVideo.supported) {
      issues.push({
        severity: 'error',
        code: 'i2v_unsupported',
        message: 'O provedor ativo não suporta animação de imagem (image-to-video).',
      })
    }
    if (!scene.motionPrompt.trim()) {
      issues.push({
        severity: 'error',
        code: 'empty_motion_prompt',
        message: 'Informe o prompt de movimento/animação para animar a imagem.',
      })
    }
  }

  // Validação de limites e formatos de referência (nunca descarta silenciosamente)
  const checkRefs =
    scene.mode === 'direct_video'
      ? capabilities.directVideo.supportsReferenceImages
      : scene.mode === 'image_only'
        ? capabilities.image.supportsReferenceImages
        : !scene.useApprovedImageId && capabilities.image.supportsReferenceImages

  if (checkRefs && effectiveRefs.length > 0) {
    if (capabilities.maxReferenceImages > 0 && effectiveRefs.length > capabilities.maxReferenceImages) {
      issues.push({
        severity: 'error',
        code: 'too_many_refs',
        message: `Limite de ${capabilities.maxReferenceImages} referência(s) excedido (${effectiveRefs.length} selecionadas). Remova o excesso antes de enviar.`,
      })
    }
    for (const ref of effectiveRefs) {
      if (!ref.availableOnDisk || ref.item.missingFromSource) {
        issues.push({
          severity: 'error',
          code: 'missing_ref_file',
          message: `A referência "${ref.item.name}" não foi encontrada no disco (${ref.item.localPath}).`,
        })
      } else if (ref.item.approvalStatus === 'rejected') {
        issues.push({
          severity: 'error', code: 'reference_rejected',
          message: `A referência "${ref.item.name}" foi rejeitada. Remova-a da cena ou aprove-a novamente.`,
        })
      } else if (capabilities.requiresUploadRightsConsent && !ref.item.uploadRightsConsented) {
        issues.push({
          severity: 'error',
          code: 'upload_rights_consent_required',
          message: `Autorize explicitamente os direitos de upload para a referência "${ref.item.name}" antes de enviar ao Google Flow.`,
        })
      }
    }
  }

  if (
    capabilities.requiresUploadRightsConsent &&
    scene.mode === 'image_then_animate' &&
    scene.useApprovedImageId
  ) {
    const img = approvedImagesById.get(scene.useApprovedImageId)
    if (img && img.exists && !img.uploadRightsConsented) {
      issues.push({
        severity: 'error',
        code: 'upload_rights_consent_required',
        message: `Autorize explicitamente os direitos de upload para a imagem aprovada "${img.name}" antes de enviar ao Google Flow.`,
      })
    }
  }

  // Valida modelo selecionado vs capacidades descobertas
  if (scene.mode === 'direct_video' && scene.settings.videoModel && capabilities.directVideo.models.length > 0) {
    if (!capabilities.directVideo.models.some((m) => m.id === scene.settings.videoModel)) {
      issues.push({
        severity: 'error',
        code: 'unsupported_video_model',
        message: `Modelo de vídeo "${scene.settings.videoModel}" não suportado pela sessão atual.`,
      })
    }
  }

  return issues
}

/** Calcula estimativa transparente de créditos para o lote a partir dos modelos reais descobertos. */
export function estimateModelCredits(
  model: FlowProviderModelOption | undefined,
  settings: Pick<FlowVideoGenerationSettings, 'resolution' | 'durationSec'>,
  outputs = 1,
): number | null {
  if (!model || model.credits === undefined || model.credits === null) return null
  let unit: number | null = null
  if (typeof model.credits === 'number' && Number.isFinite(model.credits)) {
    unit = model.credits
  } else if (typeof model.credits === 'object') {
    const table = model.credits
    const res = settings.resolution || model.resolutions?.[0] || ''
    const dur = settings.durationSec ?? model.durations?.[0]
    const candidates = [
      res && dur ? `${res}-${dur}s` : '',
      dur ? `${dur}s` : '',
      res,
      ...Object.keys(table),
    ].filter(Boolean)
    for (const k of candidates) {
      const val = table[k]
      if (typeof val === 'number' && Number.isFinite(val)) {
        unit = val
        break
      }
    }
  }
  if (unit === null) return null
  return unit * Math.max(1, Math.floor(outputs || 1))
}

export function filterVideoScenes<T extends Pick<FlowVideoScene, 'status'>>(
  scenes: readonly T[],
  filter: FlowVideoFilter,
): T[] {
  if (filter === 'all') return [...scenes]
  return scenes.filter((scene) => {
    switch (filter) {
      case 'pending':
        return scene.status === 'draft' || scene.status === 'queued' || scene.status === 'paused'
      case 'generating':
        return scene.status === 'generating_image' || scene.status === 'generating_video'
      case 'waiting_approval':
        return scene.status === 'waiting_image_approval'
      case 'completed':
        return scene.status === 'completed'
      case 'failed':
        return scene.status === 'failed' || scene.status === 'cancelled'
      default:
        return true
    }
  })
}

export type VideoQueuePlanAction =
  | { type: 'wait'; reason: 'paused' | 'capacity' | 'waiting_approval' | 'done' }
  | { type: 'submit_image'; sceneId: string; sceneNumber: number }
  | { type: 'submit_video'; sceneId: string; sceneNumber: number; sourceImageAssetId: string | null }

export const MAX_FLOW_BATCH_GENERATIONS = 3

/** Limite das cenas de imagem avulsa, independente das raias de vídeo do lote. */
export function resolveFlowImageOnlyConcurrency(
  capabilities: Pick<FlowProviderCapabilities, 'maxConcurrency' | 'sameProjectImageConcurrency'> | null | undefined,
  batch: Pick<FlowVideoBatch, 'flowProjectMode' | 'flowProjectId'>,
): number {
  // Sem vínculo remoto, só a primeira geração pode criar o projeto.
  if (batch.flowProjectMode === 'create_new' && !batch.flowProjectId) return 1
  const globalMax = Math.floor(capabilities?.maxConcurrency ?? 1)
  const sameProjectMax = Math.floor(capabilities?.sameProjectImageConcurrency ?? 1)
  // Sem confirmação de correlação 1:1 pelo provedor, mantenha uma raia.
  if (!Number.isFinite(globalMax) || !Number.isFinite(sameProjectMax)) return 1
  return Math.max(1, Math.min(MAX_FLOW_BATCH_GENERATIONS, globalMax, sameProjectMax))
}

export function resolveFlowVideoConcurrency(
  capabilities: Pick<FlowProviderCapabilities, 'maxConcurrency' | 'sameProjectVideoConcurrency'> | null | undefined,
  batch: Pick<FlowVideoBatch, 'flowProjectMode' | 'flowProjectId' | 'concurrency'>,
): number {
  if (batch.flowProjectMode === 'create_new' && !batch.flowProjectId) return 1
  const globalMax = Math.floor(capabilities?.maxConcurrency ?? 1)
  const videoMax = Math.floor(capabilities?.sameProjectVideoConcurrency ?? 1)
  if (!Number.isFinite(globalMax) || !Number.isFinite(videoMax)) return 1
  return Math.max(1, Math.min(MAX_FLOW_BATCH_GENERATIONS, batch.concurrency, globalMax, videoMax))
}

/**
 * Planejador puro e determinístico da execução em lote por cena.
 * Preserva a ordem de despacho e a barreira de aprovação de `wait_batch`.
 */
export function pickNextVideoQueueAction(input: {
  scenes: readonly FlowVideoScene[]
  batchStatus: FlowVideoBatchRunState
  approvalPolicy: FlowVideoApprovalPolicy
  batchWaitPolicy: FlowVideoBatchWaitPolicy
  maxConcurrency: number
  maxImageOnlyConcurrency?: number
  /** Resultados confirmados pelo Flow; continuam com job ativo até o arquivo ser salvo. */
  imageResultsDownloading?: ReadonlySet<string>
}): VideoQueuePlanAction {
  if (input.batchStatus === 'paused') {
    return { type: 'wait', reason: 'paused' }
  }

  const ordered = [...input.scenes].sort((a, b) => a.sortOrder - b.sortOrder || a.sceneNumber - b.sceneNumber)
  const active = ordered.filter(
    (s) => s.status === 'generating_image' || s.status === 'generating_video',
  )
  const generating = active.filter(s => !(s.mode === 'image_only' && s.status === 'generating_image' &&
    input.imageResultsDownloading?.has(s.id)))
  const inFlight = generating.length
  const cap = Math.max(1, Math.min(MAX_FLOW_BATCH_GENERATIONS, Math.floor(input.maxConcurrency || 1)))
  const imageOnlyCap = Math.max(1, Math.min(MAX_FLOW_BATCH_GENERATIONS, Math.floor(input.maxImageOnlyConcurrency ?? cap)))

  if (inFlight >= Math.max(cap, imageOnlyCap)) {
    return { type: 'wait', reason: 'capacity' }
  }

  // Em política manual + wait_batch, se qualquer cena anterior estiver aguardando aprovação, o lote espera.
  const waitingScene = ordered.find((s) => s.status === 'waiting_image_approval')
  if (waitingScene && input.batchWaitPolicy === 'wait_batch') {
    return { type: 'wait', reason: 'waiting_approval' }
  }

  for (const scene of ordered) {
    if (scene.status === 'waiting_image_approval') {
      if (input.batchWaitPolicy === 'wait_batch') {
        return { type: 'wait', reason: 'waiting_approval' }
      }
      continue
    }

    if (scene.status !== 'queued') {
      // Se uma cena anterior ainda está gerando e estamos em modo sequencial estrito (cap === 1),
      // o check de inFlight acima já segurou. Se cap > 1 e wait_batch, cenas posteriores ainda podem avançar
      // apenas se nenhuma anterior estiver aguardando aprovação.
      continue
    }

    if (scene.mode === 'image_only') {
      // Só as imagens avulsas ganham a capacidade extra. Uma animação/vídeo ativo mantém o teto original.
      const imageCap = active.some((s) => s.mode !== 'image_only' || s.status === 'generating_video')
        ? Math.min(cap, imageOnlyCap)
        : imageOnlyCap
      if (inFlight >= imageCap) return { type: 'wait', reason: 'capacity' }
      return { type: 'submit_image', sceneId: scene.id, sceneNumber: scene.sceneNumber }
    }

    if (active.length >= cap) return { type: 'wait', reason: 'capacity' }

    if (scene.mode === 'direct_video') {
      return { type: 'submit_video', sceneId: scene.id, sceneNumber: scene.sceneNumber, sourceImageAssetId: null }
    }

    // Modo image_then_animate
    if (scene.useApprovedImageId) {
      // Usuário escolheu imagem já aprovada na aba Images -> pula Fase 1 e anima direto!
      return {
        type: 'submit_video',
        sceneId: scene.id,
        sceneNumber: scene.sceneNumber,
        sourceImageAssetId: scene.useApprovedImageId,
      }
    }

    // Já existe uma imagem gerada aprovada/selecionada nesta cena?
    const approvedAsset = scene.assets.find(
      (a) =>
        a.kind === 'generated_image' &&
        (a.id === scene.selectedImageAssetId || a.approvalStatus === 'approved') &&
        a.approvalStatus !== 'rejected',
    )
    if (approvedAsset && (approvedAsset.approvalStatus === 'approved' || input.approvalPolicy === 'auto_first_valid')) {
      return {
        type: 'submit_video',
        sceneId: scene.id,
        sceneNumber: scene.sceneNumber,
        sourceImageAssetId: approvedAsset.id,
      }
    }

    // Se já existem imagens geradas pendentes de aprovação em modo manual, não gera de novo sem decisão
    const pendingImages = scene.assets.filter(
      (a) => a.kind === 'generated_image' && a.approvalStatus === 'pending',
    )
    if (pendingImages.length > 0 && input.approvalPolicy === 'manual') {
      return { type: 'wait', reason: 'waiting_approval' }
    }

    return { type: 'submit_image', sceneId: scene.id, sceneNumber: scene.sceneNumber }
  }

  if (waitingScene) {
    return { type: 'wait', reason: 'waiting_approval' }
  }
  return { type: 'wait', reason: 'done' }
}

const SCENE_HEADER_RE = /^(?:#{1,6}\s*)?(?:\d+\s*[-.)]\s*)?(?:\*{1,2}|_{1,2})?(?:CENA|CORTE|SCENE|CUT)(?:\*{1,2}|_{1,2})?\s*#?\s*(\d+)\b/im
const SCENE_SPLIT_RE = /(?=^(?:#{1,6}\s*)?(?:\d+\s*[-.)]\s*)?(?:\*{1,2}|_{1,2})?(?:CENA|CORTE|SCENE|CUT)(?:\*{1,2}|_{1,2})?\s*#?\s*\d+\b)/gim

function extractLabeledBlock(block: string, labelPattern: RegExp): string {
  const lines = block.replace(/\r\n/g, '\n').split('\n')
  const startIdx = lines.findIndex((line) => labelPattern.test(line.trim()))
  if (startIdx < 0) return ''
  let firstLine = lines[startIdx]!.replace(labelPattern, '').replace(/^[\s:—–-]+/, '').trim()
  firstLine = firstLine
    .replace(/^(?:IMAGEM|IMAGE|MOVIMENTO|ANIMA[CÇ][AÃ]O|MOTION|V[IÍ]DEO|VIDEO)\s*[:—–-]*\s*/i, '')
    .trim()
  const collected: string[] = firstLine ? [firstLine] : []
  const stopPattern =
    /^(?:#{1,6}\s*)?(?:\*{1,2})?(?:\d+\.\s*)?(?:(?:GOOGLE\s+)?FLOW|COMFY\s*UI|VEO(?:\s*\d+(?:\.\d+)?)?|KLING|RUNWAY|LTX(?:\s*[-._]?\s*\d+(?:\.\d+)?)?|IMAGEM|IMAGE|MOVIMENTO|ANIMA[CÇ][AÃ]O|MOTION|V[IÍ]DEO|VIDEO)\b/i

  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (i > startIdx && stopPattern.test(trimmed)) break
    if (/^={3,}$/.test(trimmed)) break
    if (trimmed.startsWith('```')) continue
    collected.push(line)
  }
  return collected.join('\n').trim()
}

/**
 * Converte texto colado (numerado, documento de direção ou JSON) em cenas para o módulo Vídeos,
 * preservando formatação e separando prompt de imagem / prompt de movimento quando presentes.
 */
export function parseVideoBatchPrompts(
  source: string,
  defaultMode: FlowVideoSceneMode,
): FlowBatchImportEntry[] {
  const raw = String(source ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim()
  if (!raw) return []

  // 1) JSON estruturado
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as unknown
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { scenes?: unknown[] }).scenes)
          ? (parsed as { scenes: unknown[] }).scenes
          : null
      if (arr) {
        const entries: FlowBatchImportEntry[] = []
        arr.forEach((item, idx) => {
          if (!item || typeof item !== 'object') return
          const obj = item as Record<string, unknown>
          const numRaw = Number(obj.sceneNumber ?? obj.number ?? idx + 1)
          const sceneNumber = Number.isInteger(numRaw) && numRaw > 0 ? numRaw : idx + 1
          const mode: FlowVideoSceneMode =
            obj.mode === 'direct_video' || obj.mode === 'image_then_animate' || obj.mode === 'image_only'
              ? obj.mode
              : defaultMode
          const imagePrompt = String(obj.imagePrompt ?? obj.promptImagem ?? '').trim()
          const motionPrompt = String(obj.motionPrompt ?? obj.animationPrompt ?? obj.promptMovimento ?? '').trim()
          const videoPrompt = String(obj.videoPrompt ?? obj.prompt ?? '').trim()
          if (!imagePrompt && !motionPrompt && !videoPrompt) return
          entries.push({
            sceneNumber,
            mode,
            imagePrompt: imagePrompt || (mode === 'image_then_animate' ? videoPrompt : ''),
            motionPrompt,
            videoPrompt: videoPrompt || imagePrompt,
            durationSec:
              typeof obj.durationSec === 'number' && Number.isFinite(obj.durationSec)
                ? obj.durationSec
                : null,
            aspectRatio: typeof obj.aspectRatio === 'string' ? obj.aspectRatio : null,
          })
        })
        if (entries.length > 0) return entries
      }
    } catch {
      /* cai para parser textual */
    }
  }

  // 2) Documento de direção CENA/CORTE
  if (SCENE_HEADER_RE.test(raw)) {
    const blocks = raw.split(SCENE_SPLIT_RE).map((b) => b.trim()).filter(Boolean)
    const entries: FlowBatchImportEntry[] = []
    for (const block of blocks) {
      const hdr = SCENE_HEADER_RE.exec(block)
      if (!hdr?.[1]) continue
      const sceneNumber = Number(hdr[1])
      if (!Number.isInteger(sceneNumber) || sceneNumber < 1) continue

      const imageBlock = extractLabeledBlock(
        block,
        /^(?:#{1,6}\s*)?(?:\*{1,2})?(?:\d+\.\s*)?(?:(?:GOOGLE\s+)?FLOW(?:\s*[—–\-:]\s*(?:IMAGEM|IMAGE))?|IMAGEM|IMAGE)\b/i,
      )
      const motionBlock = extractLabeledBlock(
        block,
        /^(?:#{1,6}\s*)?(?:\*{1,2})?(?:\d+\.\s*)?(?:MOVIMENTO|ANIMA[CÇ][AÃ]O|MOTION|VEO(?:\s*\d+(?:\.\d+)?)?|KLING|RUNWAY|LTX(?:\s*[-._]?\s*\d+(?:\.\d+)?)?)\b/i,
      )
      const videoBlock = extractLabeledBlock(
        block,
        /^(?:#{1,6}\s*)?(?:\*{1,2})?(?:\d+\.\s*)?(?:V[IÍ]DEO(?:\s+DIRETO)?|VIDEO)\b/i,
      )

      const fallbackBody = block
        .split('\n')
        .slice(1)
        .join('\n')
        .trim()

      const hasBothImageAndMotion = Boolean(imageBlock && motionBlock)
      const mode: FlowVideoSceneMode = hasBothImageAndMotion ? 'image_then_animate' : defaultMode
      const baseText = videoBlock || imageBlock || motionBlock || fallbackBody
      if (!baseText) continue

      entries.push({
        sceneNumber,
        mode,
        imagePrompt:
          imageBlock || (mode === 'image_then_animate' || mode === 'image_only' ? baseText : ''),
        motionPrompt: motionBlock,
        videoPrompt: videoBlock || (mode === 'direct_video' ? baseText : ''),
      })
    }
    if (entries.length > 0) {
      return entries.sort((a, b) => a.sceneNumber - b.sceneNumber)
    }
  }

  // 3) Lista numerada (1- ..., 2- ...) ou linhas/parágrafos separados
  const numbered = looksLikeNumberedSceneList(raw) ? parseNumberedSceneTexts(raw) : []
  if (numbered.length > 0) {
    return numbered.map((entry) => {
      const img = extractLabeledBlock(entry.text, /^(?:IMAGEM|IMAGE)\s*:/i)
      const mot = extractLabeledBlock(entry.text, /^(?:MOVIMENTO|ANIMA[CÇ][AÃ]O|MOTION)\s*:/i)
      const hasSplit = Boolean(img || mot)
      const mode: FlowVideoSceneMode = img && mot ? 'image_then_animate' : defaultMode
      return {
        sceneNumber: entry.number,
        mode,
        imagePrompt:
          img || (mode === 'image_then_animate' || mode === 'image_only' ? entry.text : ''),
        motionPrompt: mot,
        videoPrompt: hasSplit ? mot || img : mode === 'image_only' ? '' : entry.text,
      }
    })
  }

  // 4) Fallback: blocos separados por linha em branco viram cenas 1..N
  const paragraphs = raw
    .split(/\n(?:\s*\n)+/)
    .map((p) => p.trim())
    .filter((p) => Boolean(p) && !/^\d+\s*[-.)]\s*$/.test(p))
  return paragraphs.map((text, idx) => ({
    sceneNumber: idx + 1,
    mode: defaultMode,
    imagePrompt:
      defaultMode === 'image_then_animate' || defaultMode === 'image_only' ? text : '',
    motionPrompt: '',
    videoPrompt: defaultMode === 'direct_video' ? text : '',
  }))
}
