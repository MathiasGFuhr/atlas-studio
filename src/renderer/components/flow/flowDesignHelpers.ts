import {
  GOOGLE_FLOW_FALLBACK_IMAGE_MODELS,
  GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
  mergeUniqueModelOptions,
  type FlowProviderCapabilities,
  type FlowProviderModelOption,
  type FlowVideoAsset,
  type FlowVideoScene,
  type FlowVideoSceneMode,
  type FlowVideoScenePipelineStage,
  type FlowVideoSceneStatus,
} from '@shared/flowVideo'
import type { FlowDownloadTask } from '@shared/flowAssetDownload'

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
      case 'submitting_to_flow':
      case 'queued_in_flow':
      case 'generating_in_flow':
        if (status === 'generating_image' || status === 'generating_video') {
          return {
            label: pipelineStage === 'submitting_to_flow' ? 'Enviando ao Flow' : pipelineStage === 'queued_in_flow' ? 'Na fila do Flow' : 'Gerando no Flow',
            dotClass: 'bg-info',
            badgeClass: 'border border-info/25 bg-info/12 text-info',
          }
        }
        break
      case 'completed_in_flow':
        return {
          label: 'Concluída no Flow',
          dotClass: 'bg-accent',
          badgeClass: 'border border-accent/25 bg-accent/12 text-accent',
        }
      case 'downloading':
        return {
          label: 'Baixando',
          dotClass: 'bg-info',
          badgeClass: 'border border-info/25 bg-info/12 text-info',
        }
      case 'saved_in_atlas':
        if (status === 'completed' || status === 'waiting_image_approval') {
          return {
            label: status === 'waiting_image_approval' ? 'Salva no Atlas · Aguardando aprovação' : 'Salva no Atlas',
            dotClass: 'bg-accent',
            badgeClass: 'border border-accent/25 bg-accent/12 text-accent',
          }
        }
        break
      case 'reconciling':
        return {
          label: 'Reconciliando no Flow',
          dotClass: 'bg-caution',
          badgeClass: 'border border-caution/25 bg-caution/12 text-caution',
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
        badgeClass: 'border border-border-soft bg-elevated text-muted',
      }
    case 'generating_image':
      return {
        label: 'Gerando imagem',
        dotClass: 'bg-info',
        badgeClass: 'border border-info/25 bg-info/12 text-info',
      }
    case 'waiting_image_approval':
      return {
        label: 'Aguardando aprovação',
        dotClass: 'bg-caution',
        badgeClass: 'border border-caution/25 bg-caution/12 text-caution',
      }
    case 'generating_video':
      return {
        label: mode === 'image_then_animate' ? 'Animando' : 'Gerando vídeo',
        dotClass: 'bg-info',
        badgeClass: 'border border-info/25 bg-info/12 text-info',
      }
    case 'completed':
      return {
        label: 'Concluído',
        dotClass: 'bg-accent',
        badgeClass: 'border border-accent/25 bg-accent/12 text-accent',
      }
    case 'failed':
      return {
        label: 'Falhou',
        dotClass: 'bg-danger',
        badgeClass: 'border border-danger/25 bg-danger/12 text-danger',
      }
    case 'paused':
    case 'cancelled':
      return {
        label: 'Interrompido',
        dotClass: 'bg-caution',
        badgeClass: 'border border-caution/25 bg-caution/12 text-caution',
      }
    default:
      return {
        label: 'Pendente',
        dotClass: 'bg-muted-2',
        badgeClass: 'border border-border-soft bg-elevated text-muted',
      }
  }
}

/** A fila de exportação é independente da geração e da persistência da aprovação.
 * Um pedido aceito nunca volta a aparecer como "aguardando aprovação" durante a fila.
 * listDownloadTasks retorna o histórico do projeto do mais recente para o mais antigo. */
export function formatFlowImageDownloadStatus(
  asset: Pick<FlowVideoAsset, 'id' | 'projectId' | 'approvalStatus' | 'metadata'>,
  tasks: readonly FlowDownloadTask[] = [],
): {
  phase: 'pending' | 'approved' | 'queued' | 'running' | 'completed' | 'failed' | 'rejected'
  label: string
  shortLabel: string
  badgeClass: string
  dotClass: string
  detail?: string
} {
  const info = formatFlowSceneStatus('generating_image')
  const warning = formatFlowSceneStatus('waiting_image_approval')
  const approved = formatFlowSceneStatus('completed')
  const failed = formatFlowSceneStatus('failed')
  const saved = { badgeClass: 'border border-success/25 bg-success/12 text-success', dotClass: 'bg-success' }
  const qualitySuffix = (quality: unknown) => {
    if (quality === 'original') return ' · Original'
    return typeof quality === 'string' && /^(1k|2k|4k|8k)$/i.test(quality) ? ' · ' + quality.toUpperCase() : ''
  }
  if (asset.approvalStatus === 'rejected') {
    return { ...failed, phase: 'rejected', label: 'Rejeitada', shortLabel: 'Rejeitada' }
  }
  const matching = tasks.filter(task => task.projectId === asset.projectId && task.assetId === asset.id && task.kind === 'image')
  // Se há mais de uma qualidade pedida, a etapa em execução tem prioridade.
  const task = matching.find(item => item.status === 'running') ??
    matching.find(item => item.status === 'queued') ?? matching[0]
  if (task?.status === 'queued') {
    return { ...info, phase: 'queued', label: 'Download na fila' + qualitySuffix(task.quality), shortLabel: 'Na fila' + qualitySuffix(task.quality) }
  }
  if (task?.status === 'running') {
    return { ...info, phase: 'running', label: 'Baixando' + qualitySuffix(task.quality), shortLabel: 'Baixando' + qualitySuffix(task.quality) }
  }
  if (task?.status === 'failed') {
    return { ...failed, phase: 'failed', label: 'Falha no download' + qualitySuffix(task.quality), shortLabel: 'Falha ao baixar' + qualitySuffix(task.quality), detail: task.error ?? undefined }
  }
  // O arquivo final também é identificado após reabrir o Atlas (a fila é volátil).
  if (task?.status === 'completed' && task.filePath) {
    const label = 'Baixada' + qualitySuffix(task.quality)
    return { ...saved, phase: 'completed', label, shortLabel: label, detail: task.filePath }
  }
  if (asset.approvalStatus === 'approved') {
    if (asset.metadata.previewOnly === false || typeof asset.metadata.finalDownloadedAt === 'string') {
      const label = 'Baixada' + qualitySuffix(asset.metadata.downloadedQuality)
      return { ...saved, phase: 'completed', label, shortLabel: label }
    }
    if (asset.metadata.previewOnly === true) {
      return { ...approved, phase: 'approved', label: 'Aprovada · Não baixada', shortLabel: 'Aprovada' }
    }
    // Versões antigas sem metadados de exportação não provam um download final.
    return { ...approved, phase: 'approved', label: 'Aprovada', shortLabel: 'Aprovada' }
  }
  return { ...warning, phase: 'pending', label: 'Prévia · Aguardando aprovação', shortLabel: 'Aguardando aprovação' }
}

export type FlowImageDownloadFilter = 'downloaded' | 'not_downloaded'

/** Os filtros contam cenas pela mesma versão selecionada exibida no cabeçalho.
 * Cenas sem imagem gerada ou apenas com a versão rejeitada não são downloads pendentes.
 * Uma nova solicitação (por exemplo, upscale 4K) acompanha o estado do pedido atual. */
export function resolveFlowImageDownloadFilter(
  scene: Pick<FlowVideoScene, 'mode' | 'assets' | 'selectedImageAssetId'>,
  tasks: readonly FlowDownloadTask[] = [],
): FlowImageDownloadFilter | null {
  if (scene.mode !== 'image_only') return null
  const images = scene.assets.filter(asset => asset.kind === 'generated_image')
  const selected = images.find(asset => asset.id === scene.selectedImageAssetId) ?? images[0]
  if (!selected) return null
  const phase = formatFlowImageDownloadStatus(selected, tasks).phase
  if (phase === 'rejected') return null
  return phase === 'completed' ? 'downloaded' : 'not_downloaded'
}

export function resolveFlowVideoSceneCardProgress(
  scene: Pick<FlowVideoScene, 'status' | 'mode' | 'pipelineStage' | 'errorMessage' | 'jobs'>,
  targetStep: 'image' | 'video',
): {
  label: 'Na fila' | 'Enviando ao Flow' | 'Na fila do Flow' | 'Gerando no Flow' | 'Baixando' | 'Tentando novamente'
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
    if (scene.pipelineStage === 'submitting_to_flow') {
      return { label: 'Enviando ao Flow', tone: 'active', percent: null }
    }
    if (scene.pipelineStage === 'queued_in_flow') {
      return { label: 'Na fila do Flow', tone: 'neutral', percent: null }
    }
    return {
      label: 'Gerando no Flow',
      sublabel: targetStep === 'video' ? (scene.mode === 'image_then_animate' ? 'Animando cena' : 'Vídeo direto') : 'Preparando referências ou gerando imagem',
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
      dotClass: 'bg-muted-2',
      pillClass: 'border-border-soft bg-elevated text-muted',
    }
  }
  if (caps.isMock) {
    return {
      label: 'Modo Simulado (Dev)',
      shortLabel: 'Simulado',
      dotClass: 'bg-caution',
      pillClass: 'border-caution/30 bg-caution/10 text-caution',
    }
  }
  const provider = caps.providerId === 'atlas_flow' ? 'Atlas Flow MCP' : caps.providerLabel || 'FlowPilot'
  if (caps.connected && caps.authenticated) {
    return {
      label: `${provider} · Conectado`,
      shortLabel: 'Conectado',
      dotClass: 'bg-accent',
      pillClass: 'border-accent/25 bg-accent/10 text-accent',
    }
  }
  if (caps.connected) {
    return {
      label: `${provider} · Login pendente`,
      shortLabel: 'Login pendente',
      dotClass: 'bg-caution',
      pillClass: 'border-caution/30 bg-caution/10 text-caution',
    }
  }
  return {
    label: `${provider} desconectado`,
    shortLabel: 'Desconectado',
    dotClass: 'bg-muted-2',
    pillClass: 'border-border-soft bg-elevated text-muted',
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
  if (caps.providerId === 'flowpilot' || caps.providerId === 'atlas_flow') {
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
