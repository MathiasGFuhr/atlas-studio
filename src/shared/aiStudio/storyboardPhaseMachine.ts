/**
 * Máquina de estados persistente por produção e Barreira de Conclusão das Imagens
 * ("IMAGES FIRST, VIDEOS SECOND").
 *
 * Fonte única de verdade compartilhada entre orquestrador, SceneFrameBatchService,
 * governador global Flow, coordenador ComfyUI/RunPod, watchdog e interface.
 *
 * Regras estruturais:
 * - FASE 1 (`references_and_planning`): música, letra, conceito, Bíblia Visual, referências, storyboard e prompts.
 * - FASE 2 (`images_generation`): geração integral das imagens iniciais + download + QC progressivo + correção.
 *   Durante esta fase: ZERO novos vídeos no Flow, ZERO novos jobs no ComfyUI, ZERO contratação de GPU RunPod.
 *   Operações preparatórias locais (cortes WAV, prompts LTX, workflows, metadados) permanecem permitidas.
 * - FASE 3 (`images_barrier_check`): verificação integral da cobertura das cenas obrigatórias (não contagem de arquivos).
 * - FASE 4 (`videos_generation`): barreira satisfeita → libera simultaneamente Google Flow (B-roll I2V/T2V) e
 *   ComfyUI / RunPod (performances vocais/instrumentais com o workflow LTX selecionado).
 * - FASE 5 (`assembly_and_finalization`): montagem progressiva, Editor com IA, Expansão Cinematográfica autorizada
 *   (ciclo próprio nunca bloqueado pela barreira inicial) e finalização.
 *
 * A barreira é ESTRITAMENTE POR PRODUÇÃO (nunca global): Produção A em Fase 4 não espera Produção B em Fase 2.
 */

import type { AiStudioSceneAssetRecord, AiStudioRun } from './types'
import type {
  AiStudioIpcStoryboardScene,
  SceneFrameBatchItemState,
  SceneFrameBatchRecord,
} from './ipcTypes'
import type { ComfySceneBatchRecord } from './comfySceneBatch'
import { resolveStoryboardSceneCategory, type StoryboardSceneCategory } from './storyboardEngine'
import { evaluateSceneFrameLtx25Eligibility } from './sceneFrameQcGate'
import { classifySceneFrameQcState } from './qcClassification'

export type ProductionStoryboardPhase =
  | 'references_and_planning'
  | 'images_generation'
  | 'images_barrier_check'
  | 'videos_generation'
  | 'assembly_and_finalization'

export type SceneImageRequirementReason =
  | 'mandatory_initial_frame'
  | 'authorized_text_to_video'
  | 'existing_approved_media'
  | 'legacy_already_has_approved_video'
  | 'deferred_to_editor'

export interface SceneImageRequirement {
  sceneNumber: number
  sceneId: string
  category: StoryboardSceneCategory
  videoEngine: 'flow_veo3' | 'comfy_ltx25'
  requiresInitialFrame: boolean
  reason: SceneImageRequirementReason
  /** True quando a cena já possui vídeo definitivo aprovado e válido em disco. */
  hasApprovedVideoOnDisk: boolean
  /** True quando a cena é B-roll Text-to-Video autorizado sem exigência de frame inicial. */
  isAuthorizedTextToVideo: boolean
}

export interface BlockedImageSceneDetail {
  sceneNumber: number
  sceneId: string
  category: StoryboardSceneCategory
  status: string
  reason: string
  recoverable: boolean
}

export interface ProductionImageBarrierEvaluation {
  runId: string
  evaluatedAt: string
  /** True somente quando TODAS as cenas obrigatórias que dependem de imagem atendem 100% dos critérios. */
  satisfied: boolean
  /** Alias explícito para clareza semântica na liberação da Fase 4. */
  videosAuthorized: boolean
  /** True quando há cena obrigatória em falha irrecuperável / estratégias esgotadas. */
  hasUnrecoverableBlocker: boolean
  totalScenes: number
  requiredImageScenesCount: number
  exemptScenesCount: number
  /** Cenas obrigatórias com arquivo físico de imagem válido em disco (independente de QC). */
  imagesAvailableCount: number
  /** Cenas obrigatórias com frame aprovado, válido em disco, QC aprovado e versão persistida. */
  imagesApprovedCount: number
  /** Cenas obrigatórias em avaliação QC / aguardando reavaliação técnica do avaliador. */
  imagesEvaluatingCount: number
  /** Cenas obrigatórias reprovadas em correção/regeneração automática recuperável. */
  imagesCorrectingCount: number
  /** Cenas obrigatórias ativamente em geração/download/reconciliação no Flow. */
  imagesGeneratingCount: number
  /** Cenas obrigatórias ainda aguardando despacho na fila de imagens. */
  imagesWaitingGenerationCount: number
  /** Cenas obrigatórias bloqueadas de forma irrecuperável (esgotadas ou bloqueio permanente de referência). */
  imagesBlockedUnrecoverableCount: number
  pendingSceneNumbers: number[]
  exemptSceneNumbers: number[]
  blockedSceneDetails: BlockedImageSceneDetail[]
  sceneRequirements: SceneImageRequirement[]
  summary: string
}

export interface ProductionVideoPipelineBreakdown {
  total: number
  /** Cenas preparadas localmente (frame aprovado + prompt/WAV prontos), ainda não enviadas. */
  prepared: number
  /** Cenas enviadas/aceitas pelo provedor aguardando execução. */
  submitted: number
  /** Cenas comprovadamente em geração no provedor. */
  generating: number
  /** Cenas com vídeo baixado em disco (incluindo aguardando QC final). */
  downloaded: number
  /** Cenas com vídeo definitivo aprovado em disco. */
  approved: number
  /** Cenas pausadas ou aguardando atenção/reconciliação. */
  paused: number
  /** Cenas com erro definitivo ou reprovadas. */
  failed: number
}

export interface ProductionStoryboardPhaseState {
  version: 1
  runId: string
  phase: ProductionStoryboardPhase
  phaseLabel: string
  /** True enquanto a produção está pausada/cancelada manualmente pelo usuário. */
  pausedByUser: boolean
  cancelledByUser: boolean
  completed: boolean
  /** Permite novos despachos de vídeo (Flow B-roll e ComfyUI/RunPod) para esta produção. */
  videoDispatchAllowed: boolean
  /** Permite contratação/provisionamento de GPU RunPod para performances desta produção. */
  runpodProvisioningAllowed: boolean
  /** Permite preparação local paralela (cortes WAV, prompts LTX, workflows, metadados) sem custo remoto. */
  localParallelPrepAllowed: boolean
  /** Permite o ciclo próprio da Expansão Cinematográfica do Editor (nunca bloqueada após storyboard concluído). */
  cinematicExpansionAllowed: boolean
  /** Timestamp ISO da liberação da barreira de imagens (preservado após reinicialização). */
  barrierSatisfiedAt: string | null
  evaluatedAt: string
  barrier: ProductionImageBarrierEvaluation
  videos: {
    flow: ProductionVideoPipelineBreakdown
    comfy: ProductionVideoPipelineBreakdown
    statusLabel: string
  }
}

export interface EvaluateStoryboardPhaseInput {
  run: Pick<
    AiStudioRun,
    'id' | 'status' | 'productionState' | 'lastCheckpointStep' | 'storyboardPhaseState'
  >
  scenes: Array<
    Pick<
      AiStudioIpcStoryboardScene,
      'sceneNumber' | 'sceneKind' | 'requiresLipSync' | 'attributes'
    >
  >
  assets: AiStudioSceneAssetRecord[]
  frameBatch?: SceneFrameBatchRecord | null
  comfyBatch?: ComfySceneBatchRecord | null
  /** Opcional: verificação real em disco (no main process usa fs.existsSync + stat.size + decodificação real). */
  fileExists?: (localPath: string) => boolean
  getFileSize?: (localPath: string, recordedSize: number) => number
  /** Opcional: verifica se o arquivo de imagem é efetivamente decodificável (assinatura, dimensões, fluxo de pixels/EOF). */
  isImageDecodable?: (localPath: string) => boolean
  nowIso?: string
}

export const PHASE_LABELS: Record<ProductionStoryboardPhase, string> = {
  references_and_planning: 'Fase 1 — Referências e planejamento',
  images_generation: 'Fase 2 — Geração integral das imagens',
  images_barrier_check: 'Fase 3 — Validação final das imagens',
  videos_generation: 'Fase 4 — Geração integral dos vídeos',
  assembly_and_finalization: 'Fase 5 — Montagem e finalização',
}

const UNRECOVERABLE_FRAME_ERROR_RE =
  /MANDATORY_SCENE_REFERENCE_MISSING|TEXT_ONLY_PERFORMANCE_GENERATION_FORBIDDEN|SCENE_LINKED_REFERENCES_NOT_RESOLVED|CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED|QC_EVALUATOR_UNAVAILABLE|SUBMIT_IMAGE_UNEXPECTED_ERROR/i

function resolveSceneIdLabel(
  scene: Pick<AiStudioIpcStoryboardScene, 'sceneNumber' | 'attributes'>,
  category: StoryboardSceneCategory,
): string {
  const fromAttr = typeof scene.attributes?.sceneId === 'string' ? scene.attributes.sceneId.trim() : ''
  if (fromAttr) return fromAttr
  const prefix =
    category === 'NARRATIVE_BROLL' ? 'B' : category === 'INSTRUMENTAL_PERFORMANCE' ? 'I' : 'V'
  return `${prefix}${String(scene.sceneNumber).padStart(2, '0')}`
}

/**
 * Detecta se uma cena B-roll está explicitamente configurada como Text-to-Video autorizado
 * (dispensando exigência artificial de frame inicial).
 */
export function isSceneAuthorizedTextToVideo(
  scene: Pick<AiStudioIpcStoryboardScene, 'sceneKind' | 'requiresLipSync' | 'attributes'>,
): boolean {
  const category = resolveStoryboardSceneCategory(scene)
  if (category !== 'NARRATIVE_BROLL') return false
  const attrs = (scene.attributes ?? {}) as Record<string, unknown>
  if (attrs.requiresInitialFrame === false || attrs.skipInitialFrame === true) return true
  const modeFields = [
    attrs.generationMode,
    attrs.videoMode,
    attrs.videoGenerationMode,
    attrs.flowVideoMode,
    attrs.brollGenerationMode,
    attrs.mediaMode,
  ]
  for (const raw of modeFields) {
    const norm = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
    if (norm === 'text_to_video' || norm === 't2v' || norm === 'direct_video') {
      return true
    }
  }
  return false
}

/**
 * Detecta se a cena representa um intervalo reservado para resolução no Editor com IA (`editorial_deferred`),
 * não bloqueando a Barreira de Imagens das performances iniciais na P08.
 */
export function isSceneDeferredToEditor(
  scene: Pick<AiStudioIpcStoryboardScene, 'attributes'>,
): boolean {
  const attrs = (scene.attributes ?? {}) as Record<string, unknown>
  if (attrs.deferredToEditor === true) return true
  const covCat = String(attrs.coverageCategory ?? '').trim().toLowerCase()
  return covCat === 'editorial_deferred'
}

/**
 * Detecta se a cena declara uso explícito de mídia existente já aprovada em disco.
 */
export function hasSceneExplicitExistingApprovedMedia(
  scene: Pick<AiStudioIpcStoryboardScene, 'attributes'>,
  fileExists: (localPath: string) => boolean,
  getFileSize: (localPath: string, recordedSize: number) => number,
): boolean {
  const attrs = (scene.attributes ?? {}) as Record<string, unknown>
  const explicitPath =
    typeof attrs.existingApprovedMediaPath === 'string'
      ? attrs.existingApprovedMediaPath.trim()
      : typeof attrs.existingMediaPath === 'string'
        ? attrs.existingMediaPath.trim()
        : ''
  if (explicitPath && fileExists(explicitPath) && getFileSize(explicitPath, 1) > 0) {
    return true
  }
  return attrs.useExistingMedia === true && Boolean(attrs.existingMediaApproved === true)
}

/** Verifica se um asset de frame atende integralmente aos 6 critérios da Barreira de Imagens (incluindo decodificação real). */
export function isFrameAssetValidForBarrier(
  asset: AiStudioSceneAssetRecord | null | undefined,
  fileExists: (localPath: string) => boolean,
  getFileSize: (localPath: string, recordedSize: number) => number,
  isImageDecodable?: (localPath: string) => boolean,
): boolean {
  if (!asset || asset.assetRole !== 'frame_image') return false
  if (asset.approvalStatus !== 'approved') return false
  if (!asset.id || !Number.isFinite(asset.version) || asset.version < 1) return false
  if (!asset.localPath || !fileExists(asset.localPath)) return false
  if (getFileSize(asset.localPath, asset.fileSize) <= 0) return false
  if (isImageDecodable && !isImageDecodable(asset.localPath)) return false
  if (asset.lockedByHuman) return true
  const ltxGate = evaluateSceneFrameLtx25Eligibility(asset)
  if (!ltxGate.allowed) return false
  const qcObj = (asset.qcReport ?? null) as Record<string, unknown> | null
  const hasExplicitQcReport =
    Boolean(qcObj) &&
    (qcObj!.decision != null || qcObj!.qcState != null || qcObj!.evaluatorFailure != null)
  if (hasExplicitQcReport) {
    const qcCls = classifySceneFrameQcState(asset)
    if (qcCls.state !== 'approved') return false
  }
  if (qcObj?.artistDecharacterized === true || qcObj?.blocksLtx25 === true) return false
  return true
}

/** Verifica se um asset de vídeo final (B-roll ou LipSync) está aprovado e válido em disco. */
export function isVideoAssetApprovedOnDisk(
  asset: AiStudioSceneAssetRecord | null | undefined,
  fileExists: (localPath: string) => boolean,
  getFileSize: (localPath: string, recordedSize: number) => number,
): boolean {
  if (!asset) return false
  if (asset.assetRole !== 'broll_video' && asset.assetRole !== 'lipsync_video') return false
  if (asset.approvalStatus !== 'approved') return false
  if (!asset.localPath || !fileExists(asset.localPath)) return false
  return getFileSize(asset.localPath, asset.fileSize) > 0
}

/** Verifica se um asset de vídeo existe em disco (não rejeitado), mesmo pendente de QC. */
export function isVideoAssetDownloadedOnDisk(
  asset: AiStudioSceneAssetRecord | null | undefined,
  fileExists: (localPath: string) => boolean,
  getFileSize: (localPath: string, recordedSize: number) => number,
): boolean {
  if (!asset) return false
  if (asset.assetRole !== 'broll_video' && asset.assetRole !== 'lipsync_video') return false
  if (asset.approvalStatus === 'rejected') return false
  if (!asset.localPath || !fileExists(asset.localPath)) return false
  return getFileSize(asset.localPath, asset.fileSize) > 0
}

function isBatchItemUnrecoverablyBlocked(
  item: SceneFrameBatchItemState | null | undefined,
  batch?: Pick<SceneFrameBatchRecord, 'status' | 'approvalMode' | 'autonomousResumeRounds'> | null,
): { blocked: boolean; reason: string } {
  if (!item) return { blocked: false, reason: '' }
  if (item.lastDecisionReason === 'strategies_exhausted') {
    return {
      blocked: true,
      reason: item.lastError || 'Estratégias seguras de correção de imagem esgotadas.',
    }
  }
  if (item.lastDecisionReason === 'max_attempts_reached' && (item.status === 'rejected' || item.status === 'failed')) {
    return {
      blocked: true,
      reason: item.lastError || `Limite de ${item.maxAttempts} tentativas atingido após reprovação no QC.`,
    }
  }
  if (item.status === 'failed' && item.lastError && UNRECOVERABLE_FRAME_ERROR_RE.test(item.lastError)) {
    return {
      blocked: true,
      reason: item.lastError,
    }
  }
  const hasAutonomousStrategyRoundsLeft =
    batch?.approvalMode === 'autonomous' &&
    (batch.autonomousResumeRounds ?? 0) < 3 &&
    item.status === 'rejected' &&
    item.lastDecisionReason !== 'strategies_exhausted' &&
    item.lastDecisionReason !== 'max_attempts_reached'
  if (
    !hasAutonomousStrategyRoundsLeft &&
    (item.status === 'rejected' || item.status === 'failed') &&
    item.attempts >= item.maxAttempts &&
    item.maxAttempts > 0 &&
    batch?.status !== 'running'
  ) {
    return {
      blocked: true,
      reason: item.lastError || `Cena ${item.sceneId} falhou após ${item.attempts}/${item.maxAttempts} tentativa(s).`,
    }
  }
  return { blocked: false, reason: '' }
}

/**
 * Classifica a dependência real de frame inicial de cada cena do storyboard
 * (sem criar exigências artificiais para Text-to-Video autorizado ou mídias existentes aprovadas).
 */
export function classifySceneImageRequirements(input: {
  scenes: EvaluateStoryboardPhaseInput['scenes']
  assets: AiStudioSceneAssetRecord[]
  fileExists?: (localPath: string) => boolean
  getFileSize?: (localPath: string, recordedSize: number) => number
  isImageDecodable?: (localPath: string) => boolean
}): SceneImageRequirement[] {
  const fileExists = input.fileExists ?? ((p: string) => Boolean(p))
  const getFileSize = input.getFileSize ?? ((_p: string, recorded: number) => (recorded > 0 ? recorded : 1))
  const isImageDecodable = input.isImageDecodable

  const framesByScene = new Map<number, AiStudioSceneAssetRecord[]>()
  const videosByScene = new Map<number, AiStudioSceneAssetRecord[]>()

  for (const a of input.assets ?? []) {
    if (a.assetRole === 'frame_image') {
      const list = framesByScene.get(a.sceneNumber) ?? []
      list.push(a)
      framesByScene.set(a.sceneNumber, list)
    } else if (a.assetRole === 'broll_video' || a.assetRole === 'lipsync_video') {
      const list = videosByScene.get(a.sceneNumber) ?? []
      list.push(a)
      videosByScene.set(a.sceneNumber, list)
    }
  }

  const ordered = [...(input.scenes ?? [])].sort((a, b) => a.sceneNumber - b.sceneNumber)
  return ordered.map((scene) => {
    const category = resolveStoryboardSceneCategory(scene)
    const sceneId = resolveSceneIdLabel(scene, category)
    const videoEngine: 'flow_veo3' | 'comfy_ltx25' =
      category === 'NARRATIVE_BROLL' ? 'flow_veo3' : 'comfy_ltx25'
    const expectedVideoRole = category === 'NARRATIVE_BROLL' ? 'broll_video' : 'lipsync_video'

    const sceneVideos = (videosByScene.get(scene.sceneNumber) ?? [])
      .filter((v) => v.assetRole === expectedVideoRole)
      .sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
    const hasApprovedVideoOnDisk = sceneVideos.some((v) =>
      isVideoAssetApprovedOnDisk(v, fileExists, getFileSize),
    )

    const sceneFrames = (framesByScene.get(scene.sceneNumber) ?? []).sort(
      (a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt),
    )
    const hasApprovedFrameOnDisk = sceneFrames.some((f) =>
      isFrameAssetValidForBarrier(f, fileExists, getFileSize, isImageDecodable),
    )

    if (isSceneDeferredToEditor(scene)) {
      return {
        sceneNumber: scene.sceneNumber,
        sceneId,
        category,
        videoEngine,
        requiresInitialFrame: false,
        reason: 'deferred_to_editor',
        hasApprovedVideoOnDisk,
        isAuthorizedTextToVideo: false,
      }
    }

    const isT2v = isSceneAuthorizedTextToVideo(scene)
    if (isT2v) {
      return {
        sceneNumber: scene.sceneNumber,
        sceneId,
        category,
        videoEngine,
        requiresInitialFrame: false,
        reason: 'authorized_text_to_video',
        hasApprovedVideoOnDisk,
        isAuthorizedTextToVideo: true,
      }
    }

    if (hasSceneExplicitExistingApprovedMedia(scene, fileExists, getFileSize)) {
      return {
        sceneNumber: scene.sceneNumber,
        sceneId,
        category,
        videoEngine,
        requiresInitialFrame: false,
        reason: 'existing_approved_media',
        hasApprovedVideoOnDisk: true,
        isAuthorizedTextToVideo: false,
      }
    }

    // Produção legada ou cena com vídeo definitivo aprovado já em disco SEM frame inicial:
    // preserva o vídeo existente sem criar exigência artificial de gerar um frame retroativo.
    if (hasApprovedVideoOnDisk && !hasApprovedFrameOnDisk) {
      return {
        sceneNumber: scene.sceneNumber,
        sceneId,
        category,
        videoEngine,
        requiresInitialFrame: false,
        reason: 'legacy_already_has_approved_video',
        hasApprovedVideoOnDisk: true,
        isAuthorizedTextToVideo: false,
      }
    }

    return {
      sceneNumber: scene.sceneNumber,
      sceneId,
      category,
      videoEngine,
      requiresInitialFrame: true,
      reason: 'mandatory_initial_frame',
      hasApprovedVideoOnDisk,
      isAuthorizedTextToVideo: false,
    }
  })
}

/**
 * Avalia a Barreira de Conclusão das Imagens (FASE 3) para UMA produção específica.
 * Considera a cobertura integral de TODAS as cenas obrigatórias (jamais contagem simples de arquivos).
 */
export function evaluateProductionImageBarrier(
  input: EvaluateStoryboardPhaseInput,
): ProductionImageBarrierEvaluation {
  const evaluatedAt = input.nowIso ?? new Date().toISOString()
  const fileExists = input.fileExists ?? ((p: string) => Boolean(p))
  const getFileSize = input.getFileSize ?? ((_p: string, recorded: number) => (recorded > 0 ? recorded : 1))
  const isImageDecodable = input.isImageDecodable
  const batch = input.frameBatch ?? null

  const sceneRequirements = classifySceneImageRequirements({
    scenes: input.scenes,
    assets: input.assets,
    fileExists,
    getFileSize,
    isImageDecodable,
  })

  const framesByScene = new Map<number, AiStudioSceneAssetRecord[]>()
  for (const a of input.assets ?? []) {
    if (a.assetRole !== 'frame_image') continue
    const list = framesByScene.get(a.sceneNumber) ?? []
    list.push(a)
    framesByScene.set(a.sceneNumber, list)
  }
  for (const list of framesByScene.values()) {
    list.sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
  }

  let requiredImageScenesCount = 0
  let exemptScenesCount = 0
  let imagesAvailableCount = 0
  let imagesApprovedCount = 0
  let imagesEvaluatingCount = 0
  let imagesCorrectingCount = 0
  let imagesGeneratingCount = 0
  let imagesWaitingGenerationCount = 0
  let imagesBlockedUnrecoverableCount = 0

  const pendingSceneNumbers: number[] = []
  const exemptSceneNumbers: number[] = []
  const blockedSceneDetails: BlockedImageSceneDetail[] = []

  for (const req of sceneRequirements) {
    if (!req.requiresInitialFrame) {
      exemptScenesCount += 1
      exemptSceneNumbers.push(req.sceneNumber)
      continue
    }

    requiredImageScenesCount += 1
    const sceneFrames = framesByScene.get(req.sceneNumber) ?? []
    const item = batch?.items?.[String(req.sceneNumber)] ?? null

    const validApprovedFrame = sceneFrames.find((f) =>
      isFrameAssetValidForBarrier(f, fileExists, getFileSize, isImageDecodable),
    )
    const anyValidFileOnDisk = sceneFrames.find(
      (f) =>
        Boolean(f.localPath) &&
        fileExists(f.localPath) &&
        getFileSize(f.localPath, f.fileSize) > 0 &&
        (!isImageDecodable || isImageDecodable(f.localPath)),
    )
    if (anyValidFileOnDisk) {
      imagesAvailableCount += 1
    }

    // 1. Cena satisfeita pela barreira (frame aprovado, físico válido, QC aprovado, versão persistida)
    if (validApprovedFrame) {
      imagesApprovedCount += 1
      continue
    }

    pendingSceneNumbers.push(req.sceneNumber)

    // 2. Bloqueio irrecuperável explícito (estratégias esgotadas ou erro estrutural de referência)
    const unrec = isBatchItemUnrecoverablyBlocked(item, batch)
    if (unrec.blocked) {
      imagesBlockedUnrecoverableCount += 1
      blockedSceneDetails.push({
        sceneNumber: req.sceneNumber,
        sceneId: req.sceneId,
        category: req.category,
        status: item?.status ?? 'rejected',
        reason: unrec.reason,
        recoverable: false,
      })
      continue
    }

    // 3. Ativamente gerando / baixando / reconciliando no provedor
    const isActivelyGenerating =
      item?.status === 'generating' ||
      item?.framePipelineStage === 'preparing_request' ||
      item?.framePipelineStage === 'submitting_to_flow' ||
      item?.framePipelineStage === 'accepted_by_flow' ||
      item?.framePipelineStage === 'generating_in_flow' ||
      item?.framePipelineStage === 'awaiting_result' ||
      item?.framePipelineStage === 'completed_in_flow' ||
      item?.framePipelineStage === 'downloading' ||
      item?.framePipelineStage === 'reconciling' ||
      item?.framePipelineStage === 'recovering_connection'
    if (isActivelyGenerating) {
      imagesGeneratingCount += 1
      continue
    }

    // 4. Em avaliação de QC (ou pendente em disco aguardando QC / reavaliação do avaliador)
    const latestFrame = sceneFrames[0] ?? null
    const latestHasFile = Boolean(
      latestFrame?.localPath &&
        fileExists(latestFrame.localPath) &&
        getFileSize(latestFrame.localPath, latestFrame.fileSize) > 0,
    )
    const latestQc = latestFrame ? classifySceneFrameQcState(latestFrame) : null
    const isEvaluating =
      item?.status === 'qc_reviewing' ||
      item?.status === 'evaluating_existing' ||
      item?.framePipelineStage === 'evaluating_quality' ||
      (latestHasFile &&
        latestFrame?.approvalStatus === 'pending' &&
        (latestQc?.state === 'not_evaluated' ||
          latestQc?.state === 'evaluator_technical_error' ||
          latestQc?.state === 'inconclusive')) ||
      item?.status === 'waiting_human_approval'

    if (isEvaluating) {
      imagesEvaluatingCount += 1
      continue
    }

    // 5. Reprovada em correção / recuperação automática
    const hasRejectedHistory =
      item?.status === 'rejected' ||
      item?.framePipelineStage === 'rejected' ||
      latestFrame?.approvalStatus === 'rejected' ||
      latestQc?.state === 'rejected' ||
      Boolean(item?.lastCorrectionStrategyId)
    if (hasRejectedHistory) {
      imagesCorrectingCount += 1
      blockedSceneDetails.push({
        sceneNumber: req.sceneNumber,
        sceneId: req.sceneId,
        category: req.category,
        status: item?.status ?? 'rejected',
        reason:
          item?.lastError ||
          item?.lastQcSummary ||
          'Frame reprovado no controle de qualidade — em correção automática.',
        recoverable: true,
      })
      continue
    }

    // 6. Aguardando geração na fila
    imagesWaitingGenerationCount += 1
  }

  const totalScenes = sceneRequirements.length
  const satisfied =
    totalScenes > 0 &&
    pendingSceneNumbers.length === 0 &&
    imagesApprovedCount === requiredImageScenesCount &&
    imagesBlockedUnrecoverableCount === 0

  const hasUnrecoverableBlocker = imagesBlockedUnrecoverableCount > 0

  let summary: string
  if (totalScenes === 0) {
    summary = 'Storyboard ainda sem cenas planejadas.'
  } else if (satisfied) {
    summary =
      requiredImageScenesCount === 0
        ? `Nenhuma imagem inicial obrigatória (${exemptScenesCount} cena(s) T2V ou com mídia existente aprovada) — geração de vídeos liberada.`
        : `Barreira concluída: ${imagesApprovedCount}/${requiredImageScenesCount} imagem(ns) obrigatória(s) aprovada(s) — geração de vídeos liberada.`
  } else if (hasUnrecoverableBlocker) {
    const blockedIds = blockedSceneDetails
      .filter((d) => !d.recoverable)
      .map((d) => d.sceneId)
      .slice(0, 4)
      .join(', ')
    summary = `Barreira retida: ${imagesApprovedCount}/${requiredImageScenesCount} imagens aprovadas · ${imagesBlockedUnrecoverableCount} cena(s) bloqueada(s) (${blockedIds}).`
  } else {
    summary = `Fase de imagens em andamento: ${imagesApprovedCount}/${requiredImageScenesCount} aprovadas (${pendingSceneNumbers.length} pendente(s) antes de liberar vídeos).`
  }

  return {
    runId: input.run.id,
    evaluatedAt,
    satisfied,
    videosAuthorized: satisfied,
    hasUnrecoverableBlocker,
    totalScenes,
    requiredImageScenesCount,
    exemptScenesCount,
    imagesAvailableCount,
    imagesApprovedCount,
    imagesEvaluatingCount,
    imagesCorrectingCount,
    imagesGeneratingCount,
    imagesWaitingGenerationCount,
    imagesBlockedUnrecoverableCount,
    pendingSceneNumbers,
    exemptSceneNumbers,
    blockedSceneDetails,
    sceneRequirements,
    summary,
  }
}

function emptyVideoBreakdown(): ProductionVideoPipelineBreakdown {
  return {
    total: 0,
    prepared: 0,
    submitted: 0,
    generating: 0,
    downloaded: 0,
    approved: 0,
    paused: 0,
    failed: 0,
  }
}

/**
 * Calcula a máquina de estados completa da produção (Fases 1 a 5),
 * incluindo o estado real e não-contraditório das imagens e dos dois pipelines de vídeo (Flow e ComfyUI).
 */
export function evaluateProductionStoryboardPhaseState(
  input: EvaluateStoryboardPhaseInput,
): ProductionStoryboardPhaseState {
  const nowIso = input.nowIso ?? new Date().toISOString()
  const fileExists = input.fileExists ?? ((p: string) => Boolean(p))
  const getFileSize = input.getFileSize ?? ((_p: string, recorded: number) => (recorded > 0 ? recorded : 1))
  const run = input.run
  const frameBatch = input.frameBatch ?? null
  const comfyBatch = input.comfyBatch ?? null

  const barrier = evaluateProductionImageBarrier({ ...input, nowIso })

  const pausedByUser =
    run.status === 'paused' ||
    run.productionState === 'paused' ||
    run.lastCheckpointStep === 'paused_by_user' ||
    (frameBatch?.status === 'paused' && frameBatch.pauseReason === 'user')
  const cancelledByUser =
    run.status === 'cancelled' ||
    run.lastCheckpointStep === 'cancelled_by_user' ||
    frameBatch?.status === 'cancelled'
  const completed =
    run.status === 'completed' ||
    run.productionState === 'exported' ||
    run.lastCheckpointStep === 'manually_finalized'

  // Indexar ativos de vídeo e frame por cena
  const videosByScene = new Map<string, AiStudioSceneAssetRecord[]>()
  const framesByScene = new Map<number, AiStudioSceneAssetRecord[]>()
  for (const a of input.assets ?? []) {
    if (a.assetRole === 'frame_image') {
      const list = framesByScene.get(a.sceneNumber) ?? []
      list.push(a)
      framesByScene.set(a.sceneNumber, list)
    } else if (a.assetRole === 'broll_video' || a.assetRole === 'lipsync_video') {
      const key = `${a.sceneNumber}:${a.assetRole}`
      const list = videosByScene.get(key) ?? []
      list.push(a)
      videosByScene.set(key, list)
    }
  }
  for (const list of videosByScene.values()) {
    list.sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
  }

  const flow = emptyVideoBreakdown()
  const comfy = emptyVideoBreakdown()

  for (const req of barrier.sceneRequirements) {
    const isFlow = req.videoEngine === 'flow_veo3'
    const bucket = isFlow ? flow : comfy
    bucket.total += 1

    const role = isFlow ? 'broll_video' : 'lipsync_video'
    const sceneVideos = videosByScene.get(`${req.sceneNumber}:${role}`) ?? []
    const approvedVideo = sceneVideos.find((v) => isVideoAssetApprovedOnDisk(v, fileExists, getFileSize))
    const downloadedVideo = sceneVideos.find((v) => isVideoAssetDownloadedOnDisk(v, fileExists, getFileSize))
    const hasApprovedFrame =
      !req.requiresInitialFrame ||
      (framesByScene.get(req.sceneNumber) ?? []).some((f) =>
        isFrameAssetValidForBarrier(f, fileExists, getFileSize, input.isImageDecodable),
      )

    if (approvedVideo || req.reason === 'existing_approved_media') {
      bucket.approved += 1
      bucket.downloaded += 1
      continue
    }

    if (downloadedVideo) {
      bucket.downloaded += 1
    }

    if (isFlow) {
      const fbItem = frameBatch?.items?.[String(req.sceneNumber)] ?? null
      const stage = fbItem?.videoPipelineStage
      if (fbItem?.videoStatus === 'generating') {
        if (
          stage === 'generating_in_flow' ||
          stage === 'awaiting_result' ||
          stage === 'completed_in_flow' ||
          stage === 'downloading'
        ) {
          bucket.generating += 1
        } else if (stage === 'preparing_request' || stage === 'submitting_to_flow' || stage === 'accepted_by_flow') {
          bucket.submitted += 1
        } else {
          // Compatibilidade legada quando há providerJobId ativo
          if (fbItem.videoProviderJobId) bucket.generating += 1
          else bucket.submitted += 1
        }
      } else if (fbItem?.videoStatus === 'paused_needs_intervention') {
        bucket.paused += 1
      } else if (fbItem?.videoStatus === 'error') {
        bucket.failed += 1
      } else if (hasApprovedFrame) {
        // Frame pronto (ou T2V autorizado) — trabalho PREPARADO, nunca "Gerando vídeo"!
        bucket.prepared += 1
      }
    } else {
      const cbItem = comfyBatch?.items?.[String(req.sceneNumber)] ?? null
      if (cbItem?.state === 'generating' || cbItem?.state === 'importing') {
        bucket.generating += 1
      } else if (cbItem?.state === 'preparing' || cbItem?.state === 'queued') {
        if (comfyBatch?.status === 'running' || comfyBatch?.status === 'queued') {
          bucket.submitted += 1
        } else if (hasApprovedFrame) {
          bucket.prepared += 1
        }
      } else if (cbItem?.state === 'paused') {
        bucket.paused += 1
      } else if (cbItem?.state === 'failed') {
        bucket.failed += 1
      } else if (hasApprovedFrame) {
        bucket.prepared += 1
      }
    }
  }

  const allVideosApproved =
    barrier.totalScenes > 0 &&
    flow.approved === flow.total &&
    comfy.approved === comfy.total

  let phase: ProductionStoryboardPhase
  if (completed) {
    phase = 'assembly_and_finalization'
  } else if (barrier.totalScenes === 0) {
    phase = 'references_and_planning'
  } else if (!barrier.satisfied) {
    const inFinalBarrierCheck =
      barrier.imagesWaitingGenerationCount === 0 &&
      barrier.imagesGeneratingCount === 0 &&
      barrier.imagesCorrectingCount === 0 &&
      barrier.imagesBlockedUnrecoverableCount === 0 &&
      barrier.imagesEvaluatingCount > 0
    phase = inFinalBarrierCheck ? 'images_barrier_check' : 'images_generation'
  } else if (!allVideosApproved) {
    phase = 'videos_generation'
  } else {
    phase = 'assembly_and_finalization'
  }

  const priorSatisfiedAt = run.storyboardPhaseState?.barrierSatisfiedAt ?? null
  const barrierSatisfiedAt = barrier.satisfied ? (priorSatisfiedAt ?? nowIso) : null

  const videoDispatchAllowed = !pausedByUser && !cancelledByUser && !completed && barrier.satisfied
  const runpodProvisioningAllowed =
    videoDispatchAllowed && !completed && comfy.total > 0 && comfy.approved < comfy.total
  const localParallelPrepAllowed = !cancelledByUser && !completed && barrier.totalScenes > 0
  // Expansão cinematográfica do Editor tem ciclo próprio quando a fase inicial do storyboard já está concluída
  // (Fase 5 ou produção concluída/editando) — jamais fica bloqueada pela barreira inicial superada.
  const cinematicExpansionAllowed =
    !cancelledByUser &&
    (completed ||
      phase === 'assembly_and_finalization' ||
      run.productionState === 'editing' ||
      run.productionState === 'ready_for_review')

  let videosStatusLabel: string
  if (barrier.totalScenes === 0) {
    videosStatusLabel = 'Aguardando planejamento do storyboard.'
  } else if (!barrier.satisfied) {
    videosStatusLabel = barrier.hasUnrecoverableBlocker
      ? 'Aguardando resolução das imagens bloqueadas.'
      : 'Aguardando conclusão das imagens.'
  } else if (allVideosApproved) {
    videosStatusLabel = `Concluída: ${flow.approved + comfy.approved}/${flow.total + comfy.total} vídeos aprovados.`
  } else if (pausedByUser) {
    videosStatusLabel = 'Pausada pelo usuário.'
  } else if (cancelledByUser) {
    videosStatusLabel = 'Cancelada pelo usuário.'
  } else if (
    flow.generating + comfy.generating + flow.submitted + comfy.submitted > 0
  ) {
    videosStatusLabel = 'Em andamento.'
  } else if (flow.prepared + comfy.prepared > 0) {
    videosStatusLabel = 'Liberada — pronta para iniciar geração de vídeos.'
  } else if (flow.paused + comfy.paused + flow.failed + comfy.failed > 0) {
    videosStatusLabel = 'Com pendências de recuperação.'
  } else {
    videosStatusLabel = 'Em andamento.'
  }

  return {
    version: 1,
    runId: run.id,
    phase,
    phaseLabel: PHASE_LABELS[phase],
    pausedByUser,
    cancelledByUser,
    completed,
    videoDispatchAllowed,
    runpodProvisioningAllowed,
    localParallelPrepAllowed,
    cinematicExpansionAllowed,
    barrierSatisfiedAt,
    evaluatedAt: nowIso,
    barrier,
    videos: {
      flow,
      comfy,
      statusLabel: videosStatusLabel,
    },
  }
}
