/**
 * Fase 4 — Contratos de Expansão Criativa Aberta via Google Flow e ComfyUI / RunPod.
 *
 * Invariantes inegociáveis:
 * - Google Flow: reutiliza obrigatoriamente o projeto remoto da produção (zero duplicação),
 *   preserva modelo e modalidade escolhidos, executa de forma assíncrona sem bloquear a edição
 *   e jamais faz fallback pago silencioso.
 * - ComfyUI / RunPod: preserva LTX-2.3 HQ-A e Original (nunca substitui automaticamente),
 *   exige validação técnica para novos workflows, respeita 1 GPU por produção elegível sem
 *   limite artificial global de GPUs simultâneas, preferência de storage + fallback temporário,
 *   teto absoluto de US$ 1,11/h por Pod, encerramento automático e proibição de contratação
 *   externa fora do gerenciador autorizado do Atlas.
 */

export const CREATIVE_RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR = 1.11

export type FlowCreativeOpportunityKind =
  | 'custom_opening'
  | 'complementary_narrative'
  | 'establishing_shot'
  | 'emotional_detail'
  | 'visual_metaphor'
  | 'new_framing'
  | 'bridge_transition'
  | 'instrumental_shot'
  | 'climax_sequence'
  | 'custom_outro'

export type FlowModality = 'text_to_image' | 'image_to_video' | 'text_to_video' | 'frames_to_video'

export interface FlowCreativeExpansionPlan {
  requestId: string
  runId: string
  projectId: string
  editorProjectId: string
  /** Projeto remoto já vinculado à produção — obrigatório para impedir criação duplicada no Flow. */
  boundRemoteFlowProjectId: string
  opportunityKind: FlowCreativeOpportunityKind
  targetTimelineStartSec: number
  targetDurationSec: number
  prompt: string
  authorizedReferenceIds: string[]
  selectedModel: string
  selectedModality: FlowModality
  allowPaidFallback: false
  explicitAuthorizationId: string | null
  artisticRationale: string
}

export type ComfyCreativeWorkflowCategory =
  | 'lipsync_approved'
  | 'motion_transfer'
  | 'motion_control'
  | 'image_restoration'
  | 'upscaling'
  | 'interpolation'
  | 'masking'
  | 'segmentation'
  | 'compositing'
  | 'visual_correction'
  | 'cinematic_fx'
  | 'character_consistency'

export interface ComfyCreativeWorkflowDefinition {
  id: string
  name: string
  category: ComfyCreativeWorkflowCategory
  preservesApprovedLtx23: boolean
  isProtectedProductionDefault: boolean
  validationStatus: 'production_approved' | 'technically_validated' | 'pending_validation'
  minimumVramGb: number
  requiredNodes: string[]
  supportedInputs: Array<'video' | 'image' | 'audio' | 'mask'>
  outputKind: 'video' | 'image' | 'alpha_mask'
  estimatedSecondsPerClip: number
  notes: string
}

export interface ComfyCreativeExpansionRequest {
  requestId: string
  runId: string
  projectId: string
  editorProjectId: string
  workflowId: string
  sourceAssetPath: string
  referenceImagePaths?: string[]
  targetTimelineStartSec: number
  targetDurationSec: number
  explicitAuthorizationId: string | null
  requestedMaxUsdPerHour: number
  preferExistingStorage: boolean
  allowTemporaryFallback: boolean
  autoTerminatePodOnFinish: true
  useAtlasRunpodManagerOnly: true
  artisticRationale: string
}

export interface CreativeMediaExpansionJobRecord {
  jobId: string
  provider: 'google_flow' | 'comfyui_runpod'
  runId: string
  projectId: string
  editorProjectId: string
  status: 'queued_async' | 'running' | 'completed_pending_inspection' | 'imported_to_timeline' | 'blocked_policy' | 'failed'
  nonBlocking: true
  boundRemoteProjectId?: string | null
  workflowId?: string | null
  selectedModel?: string | null
  selectedModality?: string | null
  estimatedHourlyUsd?: number | null
  outputMediaPath: string | null
  inspectionPassed: boolean | null
  artisticRationale: string
  policyBlockReasons: string[]
  createdAt: string
  updatedAt: string
}

export const COMFY_CREATIVE_WORKFLOW_CATALOG: ComfyCreativeWorkflowDefinition[] = [
  {
    id: 'ltx-2.3-hq-a',
    name: 'LTX-2.3 HQ-A LipSync (1600×896 · Padrão Oficial)',
    category: 'lipsync_approved',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: true,
    validationStatus: 'production_approved',
    minimumVramGb: 32,
    requiredNodes: ['LTXVLoader', 'LTXVAudioLipSync'],
    supportedInputs: ['image', 'audio'],
    outputKind: 'video',
    estimatedSecondsPerClip: 180,
    notes: 'Padrão de produção aprovado; nunca substituído automaticamente.',
  },
  {
    id: 'ltx-2.3-original',
    name: 'LTX-2.3 Original LipSync (1280×704 · Alternativa Aprovada)',
    category: 'lipsync_approved',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: true,
    validationStatus: 'production_approved',
    minimumVramGb: 24,
    requiredNodes: ['LTXVLoader', 'LTXVAudioLipSync'],
    supportedInputs: ['image', 'audio'],
    outputKind: 'video',
    estimatedSecondsPerClip: 135,
    notes: 'Alternativa aprovada preservada integralmente.',
  },
  {
    id: 'ltx-2.3-hq-b',
    name: 'LTX-2.3 HQ-B Cinematic (1920×1088 · Full HD+)',
    category: 'lipsync_approved',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: false,
    validationStatus: 'technically_validated',
    minimumVramGb: 48,
    requiredNodes: ['CheckpointLoaderSimple', 'LoraLoaderModelOnly', 'LTXVLatentUpsampler', 'VAEDecodeTiled'],
    supportedInputs: ['image', 'audio'],
    outputKind: 'video',
    estimatedSecondsPerClip: 260,
    notes: 'Preset independente em 1920×1088 (latente 960×544 + upscale 2x) preservando FP8, Distilled 0.5, Euler, CFG 1, 8+3 steps e áudio travado.',
  },
  {
    id: 'ltx-2.3-hq-c',
    name: 'LTX-2.3 HQ-C Ultra Cinematic (DEV 30 steps · Experimental)',
    category: 'lipsync_approved',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: false,
    validationStatus: 'technically_validated',
    minimumVramGb: 48,
    requiredNodes: [
      'CheckpointLoaderSimple',
      'LTXVScheduler',
      'RescaleCFG',
      'LTXVSpatioTemporalGuidance',
      'LTXVModalityGuidance',
      'LTXVLatentUpsampler',
      'VAEDecodeTiled',
    ],
    supportedInputs: ['image', 'audio'],
    outputKind: 'video',
    estimatedSecondsPerClip: 540,
    notes: 'Preset experimental baseado no A2VidPipelineTwoStage oficial (30 steps DEV, CFG 3.0, STG 1.0 bloco 28, Modality 3.0, Rescale 0.7 + Stage 2 Distilled).',
  },
  {
    id: 'comfy-upscale-realesrgan-4x',
    name: 'Upscaling & Restauração Cinematográfica (Real-ESRGAN / SwinIR)',
    category: 'upscaling',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: false,
    validationStatus: 'technically_validated',
    minimumVramGb: 16,
    requiredNodes: ['UpscaleModelLoader', 'ImageUpscaleWithModel'],
    supportedInputs: ['video', 'image'],
    outputKind: 'video',
    estimatedSecondsPerClip: 45,
    notes: 'Recupera nitidez de stock ou arquivos históricos sem alterar LipSync.',
  },
  {
    id: 'comfy-rife-interpolation',
    name: 'Interpolação de Quadros (RIFE 4.x · Slow Motion Orgânico)',
    category: 'interpolation',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: false,
    validationStatus: 'technically_validated',
    minimumVramGb: 12,
    requiredNodes: ['RIFE VFI'],
    supportedInputs: ['video'],
    outputKind: 'video',
    estimatedSecondsPerClip: 30,
    notes: 'Suaviza slow-motion em B-rolls (nunca aplicar sobre cenas LipSync vocais).',
  },
  {
    id: 'comfy-sam2-subject-mask',
    name: 'Segmentação & Máscara de Sujeito (SAM2 / BiRefNet Alpha)',
    category: 'segmentation',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: false,
    validationStatus: 'technically_validated',
    minimumVramGb: 16,
    requiredNodes: ['DownloadAndLoadSAM2Model', 'Sam2Segmentation'],
    supportedInputs: ['video', 'image'],
    outputKind: 'alpha_mask',
    estimatedSecondsPerClip: 55,
    notes: 'Gera máscaras alpha para tipografia atrás do artista, dupla exposição e profundidade.',
  },
  {
    id: 'comfy-image-restoration-codeformer',
    name: 'Restauração de Detalhes & Fotografias Históricas',
    category: 'image_restoration',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: false,
    validationStatus: 'technically_validated',
    minimumVramGb: 16,
    requiredNodes: ['FaceRestoreCFWithModel'],
    supportedInputs: ['image', 'video'],
    outputKind: 'image',
    estimatedSecondsPerClip: 25,
    notes: 'Restaura fotografias de arquivo e detalhes faciais preservando identidade.',
  },
  {
    id: 'comfy-motion-control-camera',
    name: 'Motion Transfer & Camera Control Complementar',
    category: 'motion_control',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: false,
    validationStatus: 'pending_validation',
    minimumVramGb: 24,
    requiredNodes: ['ControlNetLoader', 'AnimateDiffLoader'],
    supportedInputs: ['video', 'image'],
    outputKind: 'video',
    estimatedSecondsPerClip: 120,
    notes: 'Exige validação técnica de compatibilidade antes de liberação em produção autônoma.',
  },
  {
    id: 'comfy-character-consistency-refiner',
    name: 'Refinamento de Consistência de Personagem (IP-Adapter / InstantID)',
    category: 'character_consistency',
    preservesApprovedLtx23: true,
    isProtectedProductionDefault: false,
    validationStatus: 'pending_validation',
    minimumVramGb: 24,
    requiredNodes: ['IPAdapterUnifiedLoader'],
    supportedInputs: ['image'],
    outputKind: 'image',
    estimatedSecondsPerClip: 40,
    notes: 'Exige validação técnica contra CharacterSheet antes de uso autônomo.',
  },
]

export function validateFlowCreativeExpansionPolicy(
  plan: FlowCreativeExpansionPlan,
  productionPolicy: {
    expectedRemoteFlowProjectId: string
    allowedModels: string[]
    allowedModalities: FlowModality[]
    hasActiveAuthorization: boolean
  },
): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = []

  if (!plan.boundRemoteFlowProjectId.trim()) {
    reasons.push('Projeto remoto Flow da produção ausente — proibido criar projeto duplicado.')
  } else if (
    productionPolicy.expectedRemoteFlowProjectId.trim() &&
    plan.boundRemoteFlowProjectId.trim() !== productionPolicy.expectedRemoteFlowProjectId.trim()
  ) {
    reasons.push(
      `Projeto Flow divergente (${plan.boundRemoteFlowProjectId} != ${productionPolicy.expectedRemoteFlowProjectId}): duplicação bloqueada.`,
    )
  }

  if (
    productionPolicy.allowedModels.length > 0 &&
    !productionPolicy.allowedModels.includes(plan.selectedModel)
  ) {
    reasons.push(`Modelo "${plan.selectedModel}" fora dos modelos autorizados (${productionPolicy.allowedModels.join(', ')}): fallback pago silencioso bloqueado.`)
  }

  if (
    productionPolicy.allowedModalities.length > 0 &&
    !productionPolicy.allowedModalities.includes(plan.selectedModality)
  ) {
    reasons.push(`Modalidade "${plan.selectedModality}" não autorizada nesta produção.`)
  }

  if (!productionPolicy.hasActiveAuthorization || !plan.explicitAuthorizationId?.trim()) {
    reasons.push('Geração complementar no Google Flow exige autorização explícita ativa na produção.')
  }

  if (!plan.prompt.trim() || plan.prompt.trim().length < 12) {
    reasons.push('Prompt cinematográfico insuficiente para geração complementar no Flow.')
  }

  return { allowed: reasons.length === 0, reasons }
}

export function validateComfyCreativeExpansionPolicy(
  req: ComfyCreativeExpansionRequest,
  opts: {
    hasActiveAuthorization: boolean
    quotedHourlyUsd: number | null
    availableVramGb?: number | null
    allowExperimentalWorkflows?: boolean
  },
): { allowed: boolean; reasons: string[]; workflow: ComfyCreativeWorkflowDefinition | null } {
  const reasons: string[] = []
  const workflow = COMFY_CREATIVE_WORKFLOW_CATALOG.find((w) => w.id === req.workflowId) ?? null

  if (!workflow) {
    reasons.push(`Workflow ComfyUI desconhecido: "${req.workflowId}".`)
    return { allowed: false, reasons, workflow: null }
  }

  if (!req.useAtlasRunpodManagerOnly) {
    reasons.push('Contratação direta de infraestrutura fora do gerenciador RunPod autorizado do Atlas é proibida.')
  }

  if (!req.autoTerminatePodOnFinish) {
    reasons.push('Encerramento automático de Pod temporário é obrigatório.')
  }

  if (workflow.validationStatus === 'pending_validation' && !opts.allowExperimentalWorkflows) {
    reasons.push(
      `Workflow "${workflow.id}" ainda está em estado pending_validation e requer validação técnica antes do uso em produção.`,
    )
  }

  if (!opts.hasActiveAuthorization || !req.explicitAuthorizationId?.trim()) {
    reasons.push('Expansão ComfyUI/RunPod exige autorização financeira explícita ativa.')
  }

  const effectiveCeiling = Math.min(
    CREATIVE_RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
    Number.isFinite(req.requestedMaxUsdPerHour) ? req.requestedMaxUsdPerHour : CREATIVE_RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  )

  if (req.requestedMaxUsdPerHour > CREATIVE_RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR + 1e-6) {
    reasons.push(
      `Teto solicitado (US$ ${req.requestedMaxUsdPerHour.toFixed(2)}/h) excede o teto absoluto inegociável de US$ ${CREATIVE_RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR.toFixed(2)}/h.`,
    )
  }

  if (opts.quotedHourlyUsd == null || !Number.isFinite(opts.quotedHourlyUsd)) {
    reasons.push('Preço real/h da GPU RunPod não confirmado — contratação bloqueada.')
  } else if (opts.quotedHourlyUsd > effectiveCeiling + 1e-6) {
    reasons.push(
      `Preço real da GPU (US$ ${opts.quotedHourlyUsd.toFixed(2)}/h) ultrapassa o limite permitido (US$ ${effectiveCeiling.toFixed(2)}/h).`,
    )
  }

  if (opts.availableVramGb != null && opts.availableVramGb < workflow.minimumVramGb) {
    reasons.push(
      `VRAM disponível (${opts.availableVramGb} GB) abaixo do mínimo exigido pelo workflow ${workflow.id} (${workflow.minimumVramGb} GB).`,
    )
  }

  return { allowed: reasons.length === 0, reasons, workflow }
}
