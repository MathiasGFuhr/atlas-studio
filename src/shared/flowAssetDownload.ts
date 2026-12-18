import type { FlowPilotCreditsSummary, FlowVideoBatch, FlowVideoAsset, FlowVideoScene } from './flowVideo'

/** Qualidades de exportação de mídias já geradas (não confundidas com resolução de geração). */
export type FlowAssetDownloadQuality = 'saved' | 'original' | '1k' | '2k' | '4k' | '8k' | '360p' | '720p' | '1080p'
export type FlowRemoteDownloadQuality = 'original' | '2k' | '4k' | '8k' | '720p' | '1080p'
export type FlowDownloadKind = 'image' | 'video'
export type FlowDownloadPlan = 'free' | 'plus' | 'pro' | 'ultra' | 'unknown'
export type FlowDeclaredPlan = Exclude<FlowDownloadPlan, 'unknown'>

export type FlowDownloadChoice = {
  quality: FlowAssetDownloadQuality
  label: string
  remoteQuality?: FlowRemoteDownloadQuality
  requiresCreditConfirmation?: boolean
}
export type FlowAssetDownloadInfo = {
  assetId: string
  sceneNumber: number
  kind: FlowDownloadKind
  model: string | null
  resolution: string | null
  destinationFolder: string
  existingFiles: string[]
  currentNumberedFile?: string | null
  approvalStatus?: 'pending' | 'approved' | 'rejected'
  previewOnly?: boolean
  choices: FlowDownloadChoice[]
}
export type FlowProjectDownloadOptions = { planName: string | null; planSource?: 'provider' | 'declared' | 'unknown'; items: FlowAssetDownloadInfo[] }
export type FlowProjectDownloadRequest = {
  assetIds: string[]
  imageQuality: FlowAssetDownloadQuality
  videoQuality: FlowAssetDownloadQuality
  replaceExisting?: boolean
  confirmedPaidUpscale?: boolean
  declaredPlan?: FlowDeclaredPlan | null
  requireUltra?: boolean
}
export type FlowProjectDownloadResult = { exportedFiles: string[] }

export function identifyFlowDownloadPlan(planName?: string | null): FlowDownloadPlan {
  const label = planName?.toLowerCase() ?? ''
  if (/\bultra\b/.test(label)) return 'ultra'
  if (/\bpro\b/.test(label)) return 'pro'
  if (/\bplus\b/.test(label)) return 'plus'
  if (/\b(free|gratuito|gratis|grátis)\b|sem (plano|assinatura)/.test(label)) return 'free'
  return 'unknown'
}

/** The actual provider plan takes precedence over a user declaration. */
export function resolveFlowDownloadPlan(planName: string | null, declaredPlan?: FlowDeclaredPlan | null): { plan: FlowDownloadPlan; planName: string | null; planSource: 'provider' | 'declared' | 'unknown' } {
  const detected = identifyFlowDownloadPlan(planName)
  if (detected !== 'unknown') return { plan: detected, planName, planSource: 'provider' }
  if (declaredPlan && ['free', 'plus', 'pro', 'ultra'].includes(declaredPlan)) {
    const names: Record<FlowDeclaredPlan, string> = { free: 'Gratuito', plus: 'Google AI Plus', pro: 'Google AI Pro', ultra: 'Google AI Ultra' }
    return { plan: declaredPlan, planName: names[declaredPlan], planSource: 'declared' }
  }
  return { plan: 'unknown', planName, planSource: 'unknown' }
}

export function identifyMediaDownloadQuality(kind: FlowDownloadKind, width?: number | null, height?: number | null): FlowAssetDownloadQuality | null {
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null
  if (kind === 'image') {
    const edge = Math.max(width, height)
    if (edge >= 7000) return '8k'
    if (edge >= 3500) return '4k'
    if (edge >= 1800) return '2k'
    if (edge >= 768) return '1k'
    return null
  }
  const edge = Math.min(width, height)
  if (edge >= 2000) return '4k'
  if (edge >= 1000) return '1080p'
  if (edge >= 700) return '720p'
  if (edge >= 340) return '360p'
  return null
}

const LABELS: Partial<Record<FlowAssetDownloadQuality, string>> = { '1k': '1K', '2k': '2K', '4k': '4K', '8k': '8K', '360p': '360p', '720p': '720p', '1080p': '1080p' }
export function buildFlowDownloadChoices(input: {
  kind: FlowDownloadKind
  model: string | null
  plan: FlowDownloadPlan
  savedQuality: FlowAssetDownloadQuality | null
  nativeQuality?: FlowAssetDownloadQuality | null
  remoteAvailable: boolean
  previewOnly?: boolean
}): FlowDownloadChoice[] {
  const { kind, plan, savedQuality, nativeQuality, remoteAvailable } = input
  const model = input.model?.replace(/[_-]/g, ' ') ?? null
  const choices: FlowDownloadChoice[] = [{ quality: 'saved', label: input.previewOnly ? 'Prévia / original disponível no Atlas' : 'Arquivo salvo no Atlas' }]
  const addLocal = (quality: FlowAssetDownloadQuality) => choices.push({ quality, label: `${LABELS[quality]} · ${input.previewOnly ? 'prévia' : 'já salvo'}` })
  const addRemote = (quality: FlowAssetDownloadQuality, remoteQuality: FlowRemoteDownloadQuality, paid = false) => {
    if (!choices.some((choice) => choice.quality === quality)) choices.push({ quality, label: `${LABELS[quality] ?? 'Original do Flow'} · Flow`, remoteQuality, requiresCreditConfirmation: paid })
  }
  if (savedQuality && LABELS[savedQuality]) addLocal(savedQuality)
  if (!remoteAvailable) return choices
  // O original não é um upscale. Se a cópia local foi ampliada anteriormente, recupera o nativo remoto.
  if (nativeQuality && nativeQuality !== savedQuality) addRemote(nativeQuality, 'original')
  else if (!nativeQuality && (savedQuality === '4k' || savedQuality === '8k' || savedQuality === '1080p')) addRemote('original', 'original')
  if (kind === 'image' && /nano\s*banana|imagen/i.test(model ?? '')) {
    // Regras publicadas pelo Google Flow em 17/12/2026; o provedor confirma a disponibilidade real.
    if (nativeQuality !== '2k' && nativeQuality !== '4k' && nativeQuality !== '8k') addRemote('2k', '2k')
    if (plan === 'ultra') {
      if (nativeQuality !== '4k' && nativeQuality !== '8k') addRemote('4k', '4k')
      if (/nano\s*banana\s*3\b/i.test(model ?? '') && nativeQuality === '2k') addRemote('8k', '8k')
    }
  }
  if (kind === 'video' && /omni|veo/i.test(model ?? '') && ['plus', 'pro', 'ultra'].includes(plan)) {
    if (nativeQuality === '360p' || (!nativeQuality && (savedQuality === '1080p' || savedQuality === '4k'))) addRemote('720p', '720p', true)
    if (nativeQuality !== '1080p' && nativeQuality !== '4k') addRemote('1080p', '1080p', true)
    if (plan === 'ultra' && nativeQuality !== '4k') addRemote('4k', '4k', true)
  }
  return choices
}

/** Interseção por qualidade: lotes mistos nunca oferecem uma resolução que uma cena não suporta. */
export function commonFlowDownloadChoices(items: FlowAssetDownloadInfo[], kind: FlowDownloadKind): FlowDownloadChoice[] {
  const group = items.filter((item) => item.kind === kind)
  if (!group.length) return []
  return group[0]!.choices.filter((option) => group.every((item) => item.choices.some((c) => c.quality === option.quality)))
    .map((option) => group.length === 1 ? option : {
      quality: option.quality,
      label: option.quality === 'saved' ? 'Arquivo salvo no Atlas' : LABELS[option.quality] ?? 'Original do Flow',
      requiresCreditConfirmation: group.some((item) => item.choices.some((c) => c.quality === option.quality && c.requiresCreditConfirmation)),
    })
}

/** Somente a versão escolhida por cena; as demais continuam disponíveis individualmente. */
export function selectedFlowBatchAssetIds(batch: FlowVideoBatch): string[] {
  return batch.scenes.flatMap((scene) => [scene.selectedImageAssetId, scene.selectedVideoAssetId]
    .filter((id): id is string => Boolean(id && scene.assets.some((asset) => asset.id === id && (asset.kind !== 'generated_image' || asset.approvalStatus === 'approved')))))
}

/** Fila de downloads explícitos, mantida no processo principal enquanto o Atlas estiver aberto. */
export type FlowQueuedDownloadRequest = FlowProjectDownloadRequest & {
  projectId: string
  approvePendingImageIds?: string[]
  bulkImage4k?: boolean
  remainingImagesOnly?: boolean
}
export type FlowDownloadTask = {
  id: string
  projectId: string
  assetId: string
  sceneNumber: number
  kind: FlowDownloadKind
  quality: FlowAssetDownloadQuality
  status: 'queued' | 'running' | 'completed' | 'failed'
  filePath: string | null
  error: string | null
}
export type FlowDownloadEnqueueResult = { queued: number; alreadyQueued: number; skippedExisting?: number; skippedUnavailable?: number }

export function canRequestFlow4k(credits: FlowPilotCreditsSummary | null | undefined, declaredPlan?: FlowDeclaredPlan | null): boolean {
  const names = [credits?.planName, credits?.plan, credits?.tier]
  const knownPlan = names.find(name => identifyFlowDownloadPlan(name) !== 'unknown')
  return resolveFlowDownloadPlan(knownPlan ?? null, declaredPlan).plan === 'ultra'
}

/** A galeria usa a versão selecionada de cada cena; não escolhe variantes rejeitadas nem cenas ainda gerando. */
export function getBulkFlowImageSelections(batch: FlowVideoBatch | null): Array<{ sceneId: string; assetId: string; pending: boolean }> | null {
  const scenes = batch?.scenes.filter(scene => scene.mode === 'image_only') ?? []
  if (!scenes.length) return null
  const result: Array<{ sceneId: string; assetId: string; pending: boolean }> = []
  for (const scene of scenes) {
    if (!['completed', 'waiting_image_approval'].includes(scene.status) || scene.activeJobId ||
        scene.jobs.some(job => ['queued', 'running', 'reconciliation_required'].includes(job.status))) return null
    const asset = scene.assets.find(item => item.id === scene.selectedImageAssetId && item.kind === 'generated_image' && item.approvalStatus !== 'rejected')
    if (!asset) return null
    result.push({ sceneId: scene.id, assetId: asset.id, pending: asset.approvalStatus !== 'approved' })
  }
  return result
}

/** A prévia local não é um download final. A conclusão anterior continua válida
 * mesmo se uma tentativa posterior de aumentar a resolução falhar. */
export function hasFlowImageBeenDownloaded(asset: FlowVideoAsset, tasks: readonly FlowDownloadTask[] = []): boolean {
  return asset.metadata?.previewOnly === false || typeof asset.metadata?.finalDownloadedAt === 'string' ||
    tasks.some(task => task.projectId === asset.projectId && task.assetId === asset.id && task.kind === 'image' && task.status === 'completed' && Boolean(task.filePath))
}

export function isFlowImageSceneReady(scene: FlowVideoScene): boolean {
  return scene.mode === 'image_only' && ['completed', 'waiting_image_approval'].includes(scene.status) &&
    !scene.activeJobId && !scene.jobs.some(job => ['queued', 'running', 'reconciliation_required'].includes(job.status))
}

/** Pode baixar as cenas prontas sem esperar a geração das demais. */
export function getRemainingFlowImageSelections(batch: FlowVideoBatch | null, tasks: readonly FlowDownloadTask[] = []): Array<{ sceneId: string; assetId: string; pending: boolean }> {
  return (batch?.scenes ?? []).flatMap(scene => {
    if (!isFlowImageSceneReady(scene)) return []
    const asset = scene.assets.find(item => item.id === scene.selectedImageAssetId && item.kind === 'generated_image' && ['approved', 'pending'].includes(item.approvalStatus))
    if (!asset || hasFlowImageBeenDownloaded(asset, tasks)) return []
    if (tasks.some(task => task.projectId === scene.projectId && task.sceneNumber === scene.sceneNumber && task.kind === 'image' && ['queued', 'running'].includes(task.status))) return []
    return [{ sceneId: scene.id, assetId: asset.id, pending: asset.approvalStatus === 'pending' }]
  })
}
