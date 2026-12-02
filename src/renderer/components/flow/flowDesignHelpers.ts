import {
  GOOGLE_FLOW_FALLBACK_IMAGE_MODELS,
  GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
  mergeUniqueModelOptions,
  type FlowProviderCapabilities,
  type FlowProviderModelOption,
  type FlowVideoScene,
  type FlowVideoSceneMode,
  type FlowVideoScenePipelineStage,
  type FlowVideoSceneStatus,
} from '@shared/flowVideo'

export function atlasFlowMediaUrl(
  filePath: string | null | undefined,
  thumbWidth?: 360 | 1080,
): string | null {
  const value = filePath?.trim()
  if (!value) return null
  if (/^(data:|blob:|https?:|atlas-media:)/i.test(value)) return value
  const base = `atlas-media://local/?p=${encodeURIComponent(value)}`
  return thumbWidth ? `${base}&w=${thumbWidth}` : base
}

export function formatFlowSceneStatus(
  status: FlowVideoSceneStatus,
  mode?: FlowVideoSceneMode,
  pipelineStage?: FlowVideoScenePipelineStage | null,
): { label: string; dotClass: string; badgeClass: string } {
  if (pipelineStage) {
    switch (pipelineStage) {
      case 'generating_in_flow':
        if (status === 'generating_image' || status === 'generating_video') {
          return {
            label: 'Gerando no Flow',
            dotClass: 'bg-sky-400 animate-pulse',
            badgeClass: 'bg-sky-500/15 text-sky-300',
          }
        }
        break
      case 'completed_in_flow':
        return {
          label: 'Concluída no Flow',
          dotClass: 'bg-cyan-400 animate-pulse',
          badgeClass: 'bg-cyan-500/15 text-cyan-300',
        }
      case 'downloading':
        return {
          label: 'Baixando',
          dotClass: 'bg-sky-400 animate-pulse',
          badgeClass: 'bg-sky-500/15 text-sky-300',
        }
      case 'saved_in_atlas':
        if (status === 'completed' || status === 'waiting_image_approval') {
          return {
            label: status === 'waiting_image_approval' ? 'Salva no Atlas · Aguardando aprovação' : 'Salva no Atlas',
            dotClass: 'bg-accent',
            badgeClass: 'bg-accent/15 text-accent',
          }
        }
        break
      case 'reconciling':
        return {
          label: 'Reconciliando no Flow',
          dotClass: 'bg-amber-400 animate-pulse',
          badgeClass: 'bg-amber-500/15 text-amber-300',
        }
      default:
        break
    }
  }

  switch (status) {
    case 'draft':
    case 'queued':
      return {
        label: 'Pendente',
        dotClass: 'bg-muted-2',
        badgeClass: 'bg-white/[0.06] text-muted',
      }
    case 'generating_image':
      return {
        label: 'Gerando imagem',
        dotClass: 'bg-sky-400 animate-pulse',
        badgeClass: 'bg-sky-500/15 text-sky-300',
      }
    case 'waiting_image_approval':
      return {
        label: 'Aguardando aprovação',
        dotClass: 'bg-amber-400',
        badgeClass: 'bg-amber-500/15 text-amber-300',
      }
    case 'generating_video':
      return {
        label: mode === 'image_then_animate' ? 'Animando' : 'Gerando vídeo',
        dotClass: 'bg-sky-400 animate-pulse',
        badgeClass: 'bg-sky-500/15 text-sky-300',
      }
    case 'completed':
      return {
        label: 'Concluído',
        dotClass: 'bg-accent',
        badgeClass: 'bg-accent/15 text-accent',
      }
    case 'failed':
      return {
        label: 'Falhou',
        dotClass: 'bg-danger',
        badgeClass: 'bg-danger/15 text-danger',
      }
    case 'paused':
    case 'cancelled':
      return {
        label: 'Interrompido',
        dotClass: 'bg-amber-400/80',
        badgeClass: 'bg-amber-500/12 text-amber-300/90',
      }
    default:
      return {
        label: 'Pendente',
        dotClass: 'bg-muted-2',
        badgeClass: 'bg-white/[0.06] text-muted',
      }
  }
}

export function resolveFlowVideoSceneCardProgress(
  scene: Pick<FlowVideoScene, 'status' | 'mode' | 'pipelineStage' | 'errorMessage' | 'jobs'>,
  targetStep: 'image' | 'video',
): {
  label: 'Na fila' | 'Gerando no Flow' | 'Baixando' | 'Tentando novamente'
  sublabel?: string | null
  tone: 'neutral' | 'active' | 'info' | 'warning'
  percent: null
} | null {
  const isTargetGenerating =
    targetStep === 'image' ? scene.status === 'generating_image' : scene.status === 'generating_video'
  const isQueued = scene.status === 'queued'
  const hasTransientRetryMsg = Boolean(scene.errorMessage && /retomando|tentativa|reconcil/i.test(scene.errorMessage))

  if (scene.pipelineStage === 'downloading' && (isTargetGenerating || scene.status === 'queued')) {
    return { label: 'Baixando', sublabel: 'Importando para o Atlas', tone: 'active', percent: null }
  }
  if (scene.pipelineStage === 'completed_in_flow' && isTargetGenerating) {
    return { label: 'Baixando', sublabel: 'Concluída no Flow', tone: 'info', percent: null }
  }
  if (scene.pipelineStage === 'reconciling') {
    return { label: 'Tentando novamente', sublabel: 'Reconciliando no Flow sem duplicar', tone: 'warning', percent: null }
  }
  if (isTargetGenerating) {
    return {
      label: 'Gerando no Flow',
      sublabel: targetStep === 'video' ? (scene.mode === 'image_then_animate' ? 'Animando cena' : 'Vídeo direto') : null,
      tone: 'active',
      percent: null,
    }
  }
  if (isQueued) {
    const expectsThisStep =
      targetStep === 'image'
        ? scene.mode === 'image_only' || scene.mode === 'image_then_animate'
        : scene.mode === 'direct_video' || scene.mode === 'image_then_animate'
    if (!expectsThisStep) return null
    if (hasTransientRetryMsg) {
      return { label: 'Tentando novamente', sublabel: 'Aguardando backoff seguro', tone: 'warning', percent: null }
    }
    return { label: 'Na fila', tone: 'neutral', percent: null }
  }
  return null
}

export function getProviderConnectionBadge(caps: FlowProviderCapabilities | null): {
  label: string
  shortLabel: string
  dotClass: string
  pillClass: string
} {
  if (!caps) {
    return {
      label: 'Verificando conexão…',
      shortLabel: 'Verificando…',
      dotClass: 'bg-muted-2 animate-pulse',
      pillClass: 'border-white/[0.08] bg-white/[0.04] text-muted',
    }
  }
  if (caps.isMock) {
    return {
      label: 'Modo Simulado (Dev)',
      shortLabel: 'Simulado',
      dotClass: 'bg-amber-400',
      pillClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    }
  }
  if (caps.connected && caps.authenticated) {
    return {
      label: 'FlowPilot · Conectado',
      shortLabel: 'Conectado',
      dotClass: 'bg-accent',
      pillClass: 'border-accent/25 bg-accent/10 text-accent',
    }
  }
  if (caps.connected) {
    return {
      label: 'FlowPilot · Login pendente',
      shortLabel: 'Login pendente',
      dotClass: 'bg-amber-400',
      pillClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    }
  }
  return {
    label: 'FlowPilot desconectado',
    shortLabel: 'Desconectado',
    dotClass: 'bg-muted-2',
    pillClass: 'border-white/[0.08] bg-white/[0.04] text-muted',
  }
}

export function resolveModelsForMode(
  caps: FlowProviderCapabilities | null,
  mode: 'image_only' | 'direct_video' | 'image_then_animate',
): FlowProviderModelOption[] {
  const fallback =
    mode === 'image_only' ? GOOGLE_FLOW_FALLBACK_IMAGE_MODELS : GOOGLE_FLOW_FALLBACK_VIDEO_MODELS
  if (!caps) return fallback
  const live =
    mode === 'image_only'
      ? caps.image.models
      : mode === 'direct_video'
        ? caps.directVideo.models
        : caps.imageToVideo.models
  if (caps.providerId === 'flowpilot') {
    return mergeUniqueModelOptions(live, fallback)
  }
  return live
}

export function resolveAspectRatiosForMode(
  caps: FlowProviderCapabilities | null,
  mode: 'image_only' | 'direct_video' | 'image_then_animate',
  modelId: string | null,
): string[] {
  const models = resolveModelsForMode(caps, mode)
  const selected = modelId ? models.find((m) => m.id === modelId) : models[0]
  if (selected?.aspectRatios && selected.aspectRatios.length > 0) {
    return selected.aspectRatios
  }
  if (!caps) return ['16:9', '9:16']
  if (mode === 'image_only') return caps.image.aspectRatios.length > 0 ? caps.image.aspectRatios : ['16:9', '9:16', '1:1']
  if (mode === 'direct_video') return caps.directVideo.aspectRatios.length > 0 ? caps.directVideo.aspectRatios : ['16:9', '9:16']
  return caps.imageToVideo.aspectRatios.length > 0 ? caps.imageToVideo.aspectRatios : ['16:9', '9:16']
}

export function resolveDurationsForModel(
  caps: FlowProviderCapabilities | null,
  mode: 'direct_video' | 'image_then_animate',
  modelId: string | null,
): number[] {
  const models = resolveModelsForMode(caps, mode)
  const selected = modelId ? models.find((m) => m.id === modelId) : models[0]
  if (selected?.durations && selected.durations.length > 0) {
    return selected.durations
  }
  if (!caps) return []
  return mode === 'direct_video' ? caps.directVideo.durations : caps.imageToVideo.durations
}

export function resolveResolutionsForModel(
  caps: FlowProviderCapabilities | null,
  mode: 'direct_video' | 'image_then_animate',
  modelId: string | null,
): string[] {
  const models = resolveModelsForMode(caps, mode)
  const selected = modelId ? models.find((m) => m.id === modelId) : models[0]
  if (selected?.resolutions && selected.resolutions.length > 0) {
    return selected.resolutions
  }
  if (!caps) return []
  return mode === 'direct_video' ? caps.directVideo.resolutions : caps.imageToVideo.resolutions
}

export function resolveMaxVariantsForModel(
  caps: FlowProviderCapabilities | null,
  modelId: string | null,
): number {
  if (!caps || !caps.connected || caps.image.models.length === 0) {
    return 4
  }
  const selected = modelId ? caps.image.models.find((m) => m.id === modelId) : caps.image.models[0]
  const raw = selected?.maxImageVariants ?? (caps.image.maxVariants > 0 ? caps.image.maxVariants : 4)
  return Math.max(1, Math.min(4, raw))
}

export function reconcileSettingsWithCapabilities(
  next: import('@shared/flowVideo').FlowVideoGenerationSettings,
  caps: FlowProviderCapabilities | null,
  mode: 'image_only' | 'direct_video' | 'image_then_animate',
): import('@shared/flowVideo').FlowVideoGenerationSettings {
  const models = resolveModelsForMode(caps, mode)
  const activeModelId = mode === 'image_only' ? next.imageModel : next.videoModel
  const effectiveModelId =
    activeModelId && models.some((m) => m.id === activeModelId)
      ? activeModelId
      : models[0]?.id ?? null

  const ratios = resolveAspectRatiosForMode(caps, mode, effectiveModelId)
  const aspectRatio =
    next.aspectRatio && ratios.includes(next.aspectRatio)
      ? next.aspectRatio
      : ratios[0] ?? next.aspectRatio ?? '16:9'

  let durationSec = next.durationSec
  let resolution = next.resolution
  if (mode !== 'image_only') {
    const durations = resolveDurationsForModel(caps, mode, effectiveModelId)
    if (durations.length > 0 && durationSec !== null && !durations.includes(durationSec)) {
      durationSec = durations[0] ?? null
    }
    const resolutions = resolveResolutionsForModel(caps, mode, effectiveModelId)
    if (resolutions.length > 0 && resolution !== null && !resolutions.includes(resolution)) {
      resolution = resolutions[0] ?? null
    }
  }

  const maxVariants =
    mode === 'direct_video'
      ? 1
      : resolveMaxVariantsForModel(caps, mode === 'image_only' ? effectiveModelId : next.imageModel)
  const imageVariants = Math.max(1, Math.min(maxVariants, next.imageVariants || 1))

  return {
    ...next,
    aspectRatio,
    durationSec,
    resolution,
    imageVariants,
  }
}
