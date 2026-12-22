import { comfyRunpodProxyUrl } from '../comfy'
import type { RunpodGpuCatalogEntry, RunpodPodSummary } from '../runpod'
import { assessLtxPodCompatibility, type LtxPodCompatibility } from '../runpodLtxCompat'
import {
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  assessGpuTechnicalEligibility,
  clampRunpodMaxUsdPerHour,
  getWorkflowMinimumVramGb,
  planIntelligentRunpodGpuSelection,
  resolveGpuHardwareProfile,
  type RunpodSelectionStrategy,
} from '../runpodGpuSelection'

/**
 * Manifestos verificados de modelos oficiais do Atlas AI Studio (família `LTX-2.3`:
 * `LTX-2.3 High Quality HQ-A` 1600×896 padrão aprovado e `LTX-2.3 Original` 1280×704 referência positiva).
 * Fontes estritamente limitadas aos repositórios oficiais `Lightricks/*` e `Comfy-Org/*` no Hugging Face.
 */
export type LtxPresetRuntimeId = 'ltx-2.3-hq-a' | 'ltx-2.3-hq-b' | 'ltx-2.3-hq-c' | 'ltx-2.3'
export type LtxVerifiedModelAsset = {
  id: string
  role: 'checkpoint' | 'diffusion_model' | 'lora' | 'text_encoder' | 'upscaler' | 'vae'
  name: string
  folder: 'checkpoints' | 'diffusion_models' | 'loras' | 'text_encoders' | 'latent_upscale_models' | 'vae'
  filename: string
  hfRepo: string
  hfPath: string
  url: string
  expectedSizeBytes: number
  /** SHA-256 oficial (LFS oid) verificado diretamente na API Hugging Face quando disponível. */
  expectedSha256?: string
  verifiedSource: 'Lightricks' | 'Comfy-Org'
  gated: boolean
}

export type Ltx23VerifiedModelAsset = LtxVerifiedModelAsset

/**
 * Manifesto oficial verificado do workflow `LTX-2.5` IA2V (`ltx-2.5-ia2v.api.json`).
 * Tamanhos em bytes verificados diretamente na API Hugging Face (total: 41,82 GiB / 6 modelos, 0 LoRAs).
 */
export const LTX_2_5_VERIFIED_MODEL_MANIFEST: readonly LtxVerifiedModelAsset[] = [
  {
    id: 'ltx25-transformer-int8',
    role: 'diffusion_model',
    name: 'LTX-2.5 22B Distilled Transformer (INT8 ConvRot)',
    folder: 'diffusion_models',
    filename: 'ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors',
    expectedSizeBytes: 21_504_034_224,
    verifiedSource: 'Lightricks',
    gated: true,
  },
  {
    id: 'ltx25-gemma4-12b-int8',
    role: 'text_encoder',
    name: 'Gemma 4 12B Text Encoder LTX-2.5 (INT8 ConvRot)',
    folder: 'text_encoders',
    filename: 'gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors',
    expectedSizeBytes: 15_372_969_374,
    verifiedSource: 'Lightricks',
    gated: true,
  },
  {
    id: 'ltx25-video-vae',
    role: 'vae',
    name: 'LTX-2.5 Video VAE (BF16)',
    folder: 'vae',
    filename: 'ltx-2.5-video-vae-bf16.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'vae/ltx-2.5-video-vae-bf16.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/vae/ltx-2.5-video-vae-bf16.safetensors',
    expectedSizeBytes: 1_472_223_346,
    verifiedSource: 'Lightricks',
    gated: true,
  },
  {
    id: 'ltx25-audio-vae',
    role: 'vae',
    name: 'LTX-2.5 Audio VAE (BF16)',
    folder: 'vae',
    filename: 'ltx-2.5-audio-vae-bf16.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'vae/ltx-2.5-audio-vae-bf16.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/vae/ltx-2.5-audio-vae-bf16.safetensors',
    expectedSizeBytes: 364_866_540,
    verifiedSource: 'Lightricks',
    gated: true,
  },
  {
    id: 'ltx25-spatial-upscaler',
    role: 'upscaler',
    name: 'LTX-2.5 Latent Spatial Upscaler x2 (BF16)',
    folder: 'latent_upscale_models',
    filename: 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors',
    expectedSizeBytes: 995_778_752,
    verifiedSource: 'Lightricks',
    gated: true,
  },
  {
    id: 'ltx25-gemma4-e2b-int8',
    role: 'text_encoder',
    name: 'Gemma 4 E2B IT Text Encoder (INT8 ConvRot)',
    folder: 'text_encoders',
    filename: 'gemma4_e2b_it_int8_convrot.safetensors',
    hfRepo: 'Comfy-Org/gemma-4',
    hfPath: 'text_encoders/gemma4_e2b_it_int8_convrot.safetensors',
    url: 'https://huggingface.co/Comfy-Org/gemma-4/resolve/main/text_encoders/gemma4_e2b_it_int8_convrot.safetensors',
    expectedSizeBytes: 5_199_997_904,
    verifiedSource: 'Comfy-Org',
    gated: false,
  },
] as const

export const LTX_2_3_VERIFIED_MODEL_MANIFEST: readonly LtxVerifiedModelAsset[] = [
  {
    id: 'ltx23-ckpt-dev-fp8',
    role: 'checkpoint',
    name: 'LTX-2.3 22B Dev FP8 (Checkpoint + Video/Audio VAE)',
    folder: 'checkpoints',
    filename: 'ltx-2.3-22b-dev-fp8.safetensors',
    hfRepo: 'Lightricks/LTX-2.3-fp8',
    hfPath: 'ltx-2.3-22b-dev-fp8.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.3-fp8/resolve/main/ltx-2.3-22b-dev-fp8.safetensors',
    expectedSizeBytes: 29_145_431_166,
    expectedSha256: '28606c5b5a06ce56f896d4dfcb20f212739e07a68fbe48e53638188449d26450',
    verifiedSource: 'Lightricks',
    gated: false,
  },
  {
    id: 'ltx23-lora-distilled',
    role: 'lora',
    name: 'LTX-2.3 22B Distilled 1.1 Dynamic LoRA (BF16)',
    folder: 'loras',
    filename: 'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    hfRepo: 'Comfy-Org/ltx-2.3',
    hfPath: 'split_files/loras/ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    url: 'https://huggingface.co/Comfy-Org/ltx-2.3/resolve/main/split_files/loras/ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    expectedSizeBytes: 2_741_024_390,
    expectedSha256: '31e0c0195fb841bf31af78e8b60858f489e87ddcea4a5239abc80943da65e3ac',
    verifiedSource: 'Comfy-Org',
    gated: false,
  },
  {
    id: 'ltx23-lora-gemma-abliterated',
    role: 'lora',
    name: 'Gemma 3 12B IT Abliterated LoRA (Rank 64 BF16)',
    folder: 'loras',
    filename: 'gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
    hfRepo: 'Comfy-Org/ltx-2',
    hfPath: 'split_files/loras/gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
    url: 'https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/loras/gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
    expectedSizeBytes: 628_203_616,
    expectedSha256: '87bcabeac9bec9f374232b5122d6511c2b2112d479e50176149e944b3712eb4a',
    verifiedSource: 'Comfy-Org',
    gated: false,
  },
  {
    id: 'ltx23-text-encoder-gemma3',
    role: 'text_encoder',
    name: 'Gemma 3 12B IT FP4 Mixed Text Encoder',
    folder: 'text_encoders',
    filename: 'gemma_3_12B_it_fp4_mixed.safetensors',
    hfRepo: 'Comfy-Org/ltx-2',
    hfPath: 'split_files/text_encoders/gemma_3_12B_it_fp4_mixed.safetensors',
    url: 'https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/text_encoders/gemma_3_12B_it_fp4_mixed.safetensors',
    expectedSizeBytes: 9_447_702_218,
    expectedSha256: 'aaca463d11e6d8d2a4bdb0d6299214c15ef78a3f73e0ef8113d5a9d0219b3f6d',
    verifiedSource: 'Comfy-Org',
    gated: false,
  },
  {
    id: 'ltx23-upscaler-spatial-x2',
    role: 'upscaler',
    name: 'LTX-2.3 Spatial Latent Upscaler x2 (1.1)',
    folder: 'latent_upscale_models',
    filename: 'ltx-2.3-spatial-upscaler-x2-1.1.safetensors',
    hfRepo: 'Lightricks/LTX-2.3',
    hfPath: 'ltx-2.3-spatial-upscaler-x2-1.1.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.3/resolve/main/ltx-2.3-spatial-upscaler-x2-1.1.safetensors',
    expectedSizeBytes: 995_743_560,
    expectedSha256: '5f416311fa8172b65af67530758964708d29a317b830d689a51143b7f91913ed',
    verifiedSource: 'Lightricks',
    gated: false,
  },
] as const

const VERIFIED_HF_PREFIXES = [
  'https://huggingface.co/Lightricks/',
  'https://huggingface.co/Comfy-Org/',
] as const

/** Permite downloads exclusivamente de fontes oficiais verificadas (`Lightricks/*` e `Comfy-Org/*`). */
export function isVerifiedLtxModelUrl(url: string): boolean {
  const trimmed = url.trim()
  return VERIFIED_HF_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
}
export const isVerifiedLtx23ModelUrl = isVerifiedLtxModelUrl

/** Nome padrão do Network Volume persistente compartilhado entre produções LTX-2.3 (Original e HQ-A). */
export const LTX_2_3_PERSISTENT_VOLUME_NAME = 'AtlasStudio-LTX23'
/** Nome padrão do RunPod Global Volume (elástico, independente de datacenter, 100 GB grátis) para modelos LTX-2.3. */
export const LTX_2_3_GLOBAL_VOLUME_NAME = 'AtlasStudio-LTX23-Global'
/** Ponto de montagem dedicado do Global Volume (cache frio persistente de .safetensors copiado 1× para o SSD local NVMe do Pod). */
export const LTX_2_3_GLOBAL_VOLUME_MOUNT_PATH = '/workspace-global'
/** Diretório de modelos dentro do Global Volume (copiado sequencialmente para ComfyUI/models no SSD local — jamais via symlink FUSE). */
export const LTX_2_3_GLOBAL_VOLUME_MODELS_DIR = `${LTX_2_3_GLOBAL_VOLUME_MOUNT_PATH}/models`
/** Tamanho recomendado de container disk (SSD NVMe local) ao montar Global Volume (~40 GiB modelos locais + ComfyUI + outputs MP4 + folga). */
export const LTX_2_3_GLOBAL_VOLUME_CONTAINER_DISK_GB = 80
/** Alias legado mantido apenas para leitura de metadados históricos; jamais toca em volumes LTX-2.5 sem autorização. */
export const LTX_2_5_PERSISTENT_VOLUME_NAME = LTX_2_3_PERSISTENT_VOLUME_NAME
/** Imagem oficial estável para LTX-2.3 e LTX-2.3 HQ-A (ComfyUI 0.44.0 + CUDA 12.8 + COMFYUI_PASSWORD). */
export const LTX_2_3_OFFICIAL_DOCKER_IMAGE = 'runpod/comfyui:2.5.0-comfyuiv0.44.0-cuda12.8'
/** Alias legado mantido apontando para a imagem oficial LTX-2.3. */
export const LTX_2_5_OFFICIAL_DOCKER_IMAGE = LTX_2_3_OFFICIAL_DOCKER_IMAGE
export const LTX_2_5_TEMPORARY_POD_NAME_PREFIX = 'atlas-pilot-temp-ltx25-'
export const LTX_2_3_TEMPORARY_POD_NAME_PREFIX = 'atlas-pilot-temp-ltx23-'
export const LTX_2_3_BOOTSTRAP_LOG_PATH = '/workspace/atlas-ltx23-bootstrap.log'
export const LTX_2_5_BOOTSTRAP_LOG_PATH = LTX_2_3_BOOTSTRAP_LOG_PATH
export const LTX_2_3_COMFY_PASSWORD_MIN_LENGTH = 12
/** GPUs recomendadas para LTX-2.3 HQ-A (≥ 48 GB VRAM + FP8 nativo, mais exceção explícita RTX PRO 4500 SE). */
export const LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY: readonly string[] = [
  'NVIDIA L40S',
  'NVIDIA RTX PRO 5000 Blackwell',
  'NVIDIA RTX 6000 Ada Generation',
  'NVIDIA RTX PRO 4500 Blackwell Server Edition',
  'NVIDIA L40',
]
export const LTX_2_5_ALLOWED_GPU_PRIORITY: readonly string[] = LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY

export function getOfficialLtxDockerImage(_preset: LtxPresetRuntimeId = 'ltx-2.3-hq-a'): string {
  return LTX_2_3_OFFICIAL_DOCKER_IMAGE
}

export function getVerifiedLtxModelManifest(
  _preset: LtxPresetRuntimeId = 'ltx-2.3-hq-a',
): readonly LtxVerifiedModelAsset[] {
  return LTX_2_3_VERIFIED_MODEL_MANIFEST
}

export function isAuthorizedLtx25GpuName(
  gpuName: string | null | undefined,
  memoryGb?: number | null,
  preset: LtxPresetRuntimeId = 'ltx-2.3-hq-a',
): boolean {
  const hw = resolveGpuHardwareProfile(gpuName, gpuName, memoryGb)
  return assessGpuTechnicalEligibility(hw, { workflowPreset: preset }).eligible
}

export type Ltx25NetworkVolumePlan = {
  preset: LtxPresetRuntimeId
  volumeName: string
  dockerImage: string
  mountPath: string
  modelsCount: number
  modelsTotalBytes: number
  modelsTotalGib: number
  comfyAndVenvEstimatedGib: number
  operationalHeadroomGib: number
  minimumSizeGb: number
  recommendedSizeGb: number
  comfortableSizeGb: number
  runpodRatePerGbMonthUsd: number
  estimatedMonthlyUsdMinimum: number
  estimatedMonthlyUsdRecommended: number
  estimatedMonthlyUsdComfortable: number
  allowedGpus: readonly string[]
  requiresExplicitUserApproval: true
  neverAutoDeleteVolume: true
  neverAutoExpandVolume: true
  notes: string[]
}

/**
 * Dimensiona o Network Volume persistente `AtlasStudio-LTX23` para reutilizar permanentemente
 * os 5 modelos públicos oficiais do LTX-2.3 (compartilhados entre `LTX-2.3 Original` e `LTX-2.3 HQ-A`,
 * sem HF_TOKEN e sem jamais criar, expandir ou excluir volume sem autorização explícita do usuário).
 */
export function buildLtx25NetworkVolumePlan(options?: {
  ratePerGbMonthUsd?: number
}): Ltx25NetworkVolumePlan {
  const modelsTotalBytes = LTX_2_3_VERIFIED_MODEL_MANIFEST.reduce((sum, m) => sum + m.expectedSizeBytes, 0)
  const modelsTotalGib = Number((modelsTotalBytes / 1024 ** 3).toFixed(2))
  const comfyAndVenvEstimatedGib = 14
  const minimumSizeGb = 70
  const recommendedSizeGb = 80
  const comfortableSizeGb = 100
  const operationalHeadroomGib = Number((minimumSizeGb - modelsTotalGib - comfyAndVenvEstimatedGib).toFixed(2))
  const rate = options?.ratePerGbMonthUsd ?? 0.07

  return {
    preset: 'ltx-2.3-hq-a',
    volumeName: LTX_2_3_PERSISTENT_VOLUME_NAME,
    dockerImage: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
    mountPath: '/workspace',
    modelsCount: LTX_2_3_VERIFIED_MODEL_MANIFEST.length,
    modelsTotalBytes,
    modelsTotalGib,
    comfyAndVenvEstimatedGib,
    operationalHeadroomGib,
    minimumSizeGb,
    recommendedSizeGb,
    comfortableSizeGb,
    runpodRatePerGbMonthUsd: rate,
    estimatedMonthlyUsdMinimum: Number((minimumSizeGb * rate).toFixed(2)),
    estimatedMonthlyUsdRecommended: Number((recommendedSizeGb * rate).toFixed(2)),
    estimatedMonthlyUsdComfortable: Number((comfortableSizeGb * rate).toFixed(2)),
    allowedGpus: LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY,
    requiresExplicitUserApproval: true,
    neverAutoDeleteVolume: true,
    neverAutoExpandVolume: true,
    notes: [
      `5 modelos públicos oficiais LTX-2.3 (Lightricks + Comfy-Org, sem HF_TOKEN) = ${modelsTotalGib} GiB reais.`,
      'Os mesmos 5 modelos alimentam tanto o LTX-2.3 Original (1280×704) quanto o LTX-2.3 High Quality HQ-A (1600×896).',
      'ComfyUI v0.44.0 + venv CUDA 12.8 + cache em /workspace ocupam ~10–14 GiB.',
      `Volume de ${minimumSizeGb}–${recommendedSizeGb} GB (~US$ ${(recommendedSizeGb * rate).toFixed(2)}/mês) comporta todos os 5 modelos com limpeza automática de temporários.`,
      'O Atlas jamais cria, exclui ou altera Network Volumes sem autorização explícita do usuário.',
    ],
  }
}

/**
 * Comando seguro de limpeza pós-produção no Pod temporário (executado SOMENTE após download e
 * verificação SHA-256 do vídeo final): remove exclusivamente arquivos temporários de input/output/temp
 * e arquivos `.part` incompletos, preservando 100% dos modelos `.safetensors` no Network Volume.
 *
 * Em modo de storage compartilhado (`sharedStorage: true`) ou com escopo explícito (`uploadPrefix` /
 * `outputSubpath`), remove APENAS os arquivos pertencentes à produção/cena atual — jamais toca em
 * `output/atlas/*`, `temp/*` nem `.part` de downloads em andamento de outros Pods no mesmo volume.
 */
export function buildLtx25TempCleanupCommand(
  batchKeyPrefix?: string,
  options?: {
    sharedStorage?: boolean
    uploadPrefix?: string
    outputSubpath?: string
  },
): string {
  const safePrefix = (batchKeyPrefix ?? 'atlas_').replace(/[^a-zA-Z0-9_-]/g, '') || 'atlas_'
  const safeUploadPrefix = (options?.uploadPrefix ?? safePrefix).replace(/[^a-zA-Z0-9_-]/g, '') || safePrefix
  const safeOutputSubpath = options?.outputSubpath
    ? options.outputSubpath
        .replace(/\\/g, '/')
        .replace(/\.\./g, '')
        .replace(/[^a-zA-Z0-9_/-]/g, '')
        .replace(/^\/+/, '')
    : ''
  const isolatedOnly = Boolean(options?.sharedStorage || options?.uploadPrefix || safeOutputSubpath)

  if (isolatedOnly) {
    const outputCleanup = safeOutputSubpath
      ? `rm -f "$base"/output/${safeOutputSubpath}* 2>/dev/null || true;`
      : `rm -f "$base"/output/${safePrefix}* 2>/dev/null || true;`
    const parentBatchDir = safeOutputSubpath.includes('/')
      ? safeOutputSubpath.split('/').slice(0, -1).join('/')
      : ''
    const rmdirCmd = parentBatchDir
      ? `rmdir "$base"/output/${parentBatchDir} 2>/dev/null || true;`
      : ''
    return [
      'for base in /workspace/runpod-slim/ComfyUI /workspace/ComfyUI /ComfyUI /opt/ComfyUI; do',
      'if [ -d "$base" ]; then',
      `rm -f "$base"/input/${safeUploadPrefix}* 2>/dev/null || true;`,
      outputCleanup,
      rmdirCmd,
      'fi; done;',
      'df -BG /workspace 2>/dev/null | tail -n 1 || true',
    ]
      .filter(Boolean)
      .join(' ')
  }

  return [
    'for base in /workspace/runpod-slim/ComfyUI /workspace/ComfyUI /ComfyUI /opt/ComfyUI; do',
    'if [ -d "$base" ]; then',
    `rm -f "$base"/input/${safePrefix}* "$base"/output/${safePrefix}* "$base"/output/atlas/* "$base"/temp/* 2>/dev/null || true;`,
    'rm -f "$base"/models/*/*.part "$base"/models/*/*.tmp 2>/dev/null || true;',
    'fi; done;',
    'rm -rf /workspace/.cache/huggingface/hub/models--*/blobs/*.incomplete /tmp/atlas_ltx_dl.sh 2>/dev/null || true;',
    'df -BG /workspace 2>/dev/null | tail -n 1 || true',
  ].join(' ')
}

const SECURE_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_'

/**
 * Gera senha aleatória criptograficamente segura (>= 12 caracteres) para `COMFYUI_PASSWORD`
 * em cada Pod temporário. Usa exclusivamente charset seguro para HTTP Bearer/Basic e env.
 */
export function generateSecureComfyPassword(length = 28): string {
  const targetLen = Math.max(LTX_2_3_COMFY_PASSWORD_MIN_LENGTH, Math.min(64, Math.floor(length)))
  const bytes = new Uint8Array(targetLen)
  const webCrypto = globalThis.crypto
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes)
  } else {
    throw new Error('CSPRNG indisponível para gerar COMFYUI_PASSWORD seguro.')
  }
  let out = ''
  for (let i = 0; i < targetLen; i += 1) {
    out += SECURE_PASSWORD_ALPHABET[bytes[i]! % SECURE_PASSWORD_ALPHABET.length]!
  }
  return out
}

/**
 * Remove segredos conhecidos (senhas temporárias, HF_TOKEN, cabeçalhos Bearer/Basic) de textos
 * antes de gravar logs, checkpoints, metadados ou mensagens de erro.
 */
export function sanitizeSecretsFromText(
  text: string,
  secrets: readonly (string | null | undefined)[] = [],
): string {
  let safe = String(text ?? '')
  for (const raw of secrets) {
    const secret = String(raw ?? '').trim()
    if (secret.length >= 6) {
      safe = safe.split(secret).join('[redacted]')
      const encoded = encodeURIComponent(secret)
      if (encoded !== secret) {
        safe = safe.split(encoded).join('[redacted]')
      }
    }
  }
  safe = safe
    .replace(/(Authorization\s*:\s*)(Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi, '$1$2 [redacted]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._+/=-]{10,}/gi, '$1 [redacted]')
    .replace(/(COMFYUI_PASSWORD|HF_TOKEN|JUPYTER_PASSWORD|FILEBROWSER_PASSWORD)\s*[:=]\s*[^\s,"'}]+/gi, '$1=[redacted]')
    .replace(/([?&]token=)[^&\s"']+/gi, '$1[redacted]')
  return safe
}

const FATAL_COMFY_CONTAINER_LOG_PATTERNS: readonly RegExp[] = [
  /COMFYUI_PASSWORD[^\r\n]*(?:not set|shorter than|too short|was not started)/i,
  /ComfyUI was not started/i,
  /ComfyUI is not restarted/i,
  /CUDA forward compat:\s*UNAVAILABLE/i,
  /RuntimeError:\s*Found no NVIDIA driver/i,
  /NVIDIA driver on your system is too old/i,
  /No space left on device/i,
  /Fatal Python error/i,
  /auth_proxy[^\r\n]*(?:refuses to start|exceeded max fast failures|Traceback)/i,
  /(?:sqlite3\.)?OperationalError:\s*database is locked/i,
  /torch\.OutOfMemoryError|CUDA out of memory/i,
  /OSError:\s*\[Errno 98\]\s*Address already in use/i,
  /ModuleNotFoundError:\s*No module named/i,
]

/**
 * Inspeciona linhas de log do container RunPod durante o boot da porta 8188 e identifica
 * imediatamente erros fatais de inicialização (evitando manter GPU ligada aguardando serviço morto).
 */
export function detectFatalComfyContainerLogError(
  lines: readonly string[],
  secrets: readonly (string | null | undefined)[] = [],
): string | null {
  for (const rawLine of lines) {
    const line = String(rawLine ?? '').trim()
    if (!line) continue
    for (const rx of FATAL_COMFY_CONTAINER_LOG_PATTERNS) {
      if (rx.test(line)) {
        return sanitizeSecretsFromText(line, secrets).slice(0, 260)
      }
    }
  }
  return null
}

export function isTemporaryPilotPodName(name: string | null | undefined): boolean {
  const trimmed = String(name ?? '').trim()
  return (
    trimmed.startsWith(LTX_2_5_TEMPORARY_POD_NAME_PREFIX) ||
    trimmed.startsWith(LTX_2_3_TEMPORARY_POD_NAME_PREFIX)
  )
}

export type TemporaryPodGpuOption = {
  gpuId: string
  displayName: string
  memoryGb: number | null
  costPerHr: number
  availability: string
  selectionReason: string
}

/**
 * Seleciona e ordena GPUs elegíveis do catálogo RunPod para criação de 1 Pod temporário LTX-2.3.
 * Não limita a uma lista fixa de modelos (aceita placas novas compatíveis), respeita o teto absoluto
 * de US$ 1,11/h, exige preço real confirmado, mínimo de 32 GB VRAM para HQ-A (24 GB para Original)
 * e prefere GPUs >= 48 GB quando entregam melhor desempenho e custo-benefício.
 */
export function selectBestTemporaryPodGpuCandidates(
  catalog: RunpodGpuCatalogEntry[],
  options: {
    allowedGpuIds?: readonly string[]
    maxCostPerHr?: number | null
    preferredCloud?: 'SECURE' | 'COMMUNITY' | 'ANY'
    targetPreset?: LtxPresetRuntimeId
    strategy?: RunpodSelectionStrategy
  } = {},
): TemporaryPodGpuOption[] {
  const targetPreset = options.targetPreset ?? 'ltx-2.3-hq-a'
  const effectiveMax = clampRunpodMaxUsdPerHour(options.maxCostPerHr ?? RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR)
  const plan = planIntelligentRunpodGpuSelection({
    workflowPreset: targetPreset,
    pods: [],
    gpuCatalog: catalog,
    networkVolumes: [],
    dataCenters: [],
    maxUsdPerHour: effectiveMax,
    strategy: options.strategy,
    useNetworkVolume: false,
    preferredCloud: options.preferredCloud ?? 'ANY',
    explicitGpuFilter:
      options.allowedGpuIds && options.allowedGpuIds.length > 0 ? options.allowedGpuIds : null,
  })

  return plan.candidates.map((cand) => ({
    gpuId: cand.gpuId,
    displayName: cand.gpuDisplayName,
    memoryGb: cand.vramGb,
    costPerHr: cand.confirmedHourlyPriceUsd,
    availability: cand.availability,
    selectionReason: `${cand.gpuDisplayName} (${cand.vramGb ?? '?'} GB · US$ ${cand.confirmedHourlyPriceUsd.toFixed(2)}/h · disp. ${cand.availability} · score ${cand.score.toFixed(0)})`,
  }))
}

/**
 * Gera comando de inicialização seguro para o Pod temporário `runpod/comfyui`:
 * - Executa o `/start.sh` oficial em primeiro plano sem alterar o ComfyUI nativo.
 * - Em segundo plano, localiza a pasta real `models/` do ComfyUI, registra `df`/`nvidia-smi`,
 *   reutiliza arquivos já completos e baixa em 2 fluxos paralelos apenas os 5 modelos oficiais
 *   verificados (`Lightricks/*` e `Comfy-Org/*`) com rename atômico `.part` e checagem de tamanho.
 * - Usa `$HF_TOKEN` apenas via env do container, sem jamais imprimir credenciais em log.
 */
export function buildLtx23VerifiedBootstrapCommand(): string {
  const ckpt = LTX_2_3_VERIFIED_MODEL_MANIFEST[0]!
  const others = LTX_2_3_VERIFIED_MODEL_MANIFEST.slice(1)
  const otherCalls = others
    .map((m) => `dl ${m.folder} ${m.filename} "${m.url}" ${m.expectedSizeBytes} "${m.expectedSha256 ?? ''}"`)
    .join(' && ')

  return [
    '(',
    `LOG=${LTX_2_3_BOOTSTRAP_LOG_PATH};`,
    'echo "[ATLAS-LTX23] BOOTSTRAP_START $(date -Is)" > "$LOG";',
    'df -BG /workspace >> "$LOG" 2>&1 || true;',
    'nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv >> "$LOG" 2>&1 || true;',
    'M=""; for i in $(seq 1 120); do for d in /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models /ComfyUI/models /opt/ComfyUI/models; do if [ -d "$d" ]; then M="$d"; break 2; fi; done; sleep 2; done;',
    'if [ -z "$M" ]; then echo "[ATLAS-LTX23] BOOTSTRAP_FAILED models_dir_not_found" >> "$LOG"; exit 1; fi;',
    'echo "[ATLAS-LTX23] MODELS_DIR=$M" >> "$LOG";',
    'chk(){ python3 -c "import json,os,struct,sys;p=sys.argv[1];exp=int(sys.argv[2]);sz=os.stat(p).st_size;assert sz==exp;f=open(p,\'rb\');n=struct.unpack(\'<Q\',f.read(8))[0];assert 2<=n<1e8;h=json.loads(f.read(n).decode(\'utf-8\'));mx=max((v[\'data_offsets\'][1] for k,v in h.items() if k!=\'__metadata__\'),default=-1);assert mx>0 and 8+n+mx==sz" "$1" "$2" 2>/dev/null; };',
    'ok(){ sz=$(stat -L -c%s "$1" 2>/dev/null || echo 0); [ "$sz" -eq "$2" ] || return 1; if command -v python3 >/dev/null 2>&1; then chk "$1" "$2" || return 1; fi; if [ -n "$3" ] && command -v sha256sum >/dev/null 2>&1; then [ "$(sha256sum "$1" | awk \'{print $1}\')" = "$3" ] || return 1; fi; return 0; };',
    'dl(){ mkdir -p "$M/$1"; f="$M/$1/$2"; exp="$4"; sha="$5";',
    'if ok "$f" "$exp" "$sha"; then echo "[ATLAS-LTX23] REUSED $1/$2 ($sz)" >> "$LOG"; return 0; fi;',
    'echo "[ATLAS-LTX23] DOWNLOADING $1/$2" >> "$LOG"; rm -f "$f.part";',
    'if command -v aria2c >/dev/null 2>&1; then',
    'if [ -n "$HF_TOKEN" ]; then aria2c -x 16 -s 16 -k 4M --file-allocation=none --console-log-level=warn --summary-interval=0 --header="Authorization: Bearer $HF_TOKEN" -d "$M/$1" -o "$2.part" "$3" >> "$LOG" 2>&1;',
    'else aria2c -x 16 -s 16 -k 4M --file-allocation=none --console-log-level=warn --summary-interval=0 -d "$M/$1" -o "$2.part" "$3" >> "$LOG" 2>&1; fi;',
    'else',
    'if [ -n "$HF_TOKEN" ]; then curl -fL --retry 3 --retry-delay 2 -sS -H "Authorization: Bearer $HF_TOKEN" "$3" -o "$f.part" >> "$LOG" 2>&1;',
    'else curl -fL --retry 3 --retry-delay 2 -sS "$3" -o "$f.part" >> "$LOG" 2>&1; fi;',
    'fi;',
    'if ok "$f.part" "$exp" "$sha"; then mv -f "$f.part" "$f"; echo "[ATLAS-LTX23] VERIFIED $1/$2 ($sz)" >> "$LOG"; return 0;',
    'else rm -f "$f.part"; echo "[ATLAS-LTX23] INTEGRITY_FAIL $1/$2 ($sz != $exp)" >> "$LOG"; return 1; fi;',
    '};',
    `(dl ${ckpt.folder} ${ckpt.filename} "${ckpt.url}" ${ckpt.expectedSizeBytes} "${ckpt.expectedSha256 ?? ''}") & p1=$!;`,
    `(${otherCalls}) & p2=$!;`,
    'wait $p1; r1=$?; wait $p2; r2=$?;',
    'if [ "$r1" -eq 0 ] && [ "$r2" -eq 0 ]; then echo "[ATLAS-LTX23] ALL_MODELS_READY" >> "$LOG"; else echo "[ATLAS-LTX23] BOOTSTRAP_FAILED r1=$r1 r2=$r2" >> "$LOG"; fi',
    ') &',
    'for s in /start.sh /entrypoint.sh /init; do if [ -x "$s" ]; then exec "$s"; fi; done; exec sleep infinity',
  ].join(' ')
}

export function buildLtx23ExecDownloadCommand(
  assets: readonly Ltx23VerifiedModelAsset[] = LTX_2_3_VERIFIED_MODEL_MANIFEST,
  options?: {
    sharedVolumeLock?: boolean
    /** Ponto de montagem do Global Volume (ex.: `/workspace-global`). Quando informado, trata o volume como cache frio: copia sequencialmente para o SSD NVMe local (`ComfyUI/models`, com fallback para Hugging Face) e jamais cria symlinks sobre FUSE. */
    globalVolumeMountPath?: string | null
    podId?: string | null
  },
): string {
  const verified = assets.filter((a) => isVerifiedLtx23ModelUrl(a.url))
  const big = verified.filter((a) => a.expectedSizeBytes >= 10_000_000_000)
  const small = verified.filter((a) => a.expectedSizeBytes < 10_000_000_000)
  const shortUrl = (m: Ltx23VerifiedModelAsset) => {
    let u = m.url
      .replace(/^https:\/\/huggingface\.co\//, '$U/')
      .replace(/\/resolve\/main\/split_files\//, '/$S/')
      .replace(/\/resolve\/main\//, '/$R/')
    if (u.endsWith('/' + m.filename)) {
      u = u.slice(0, -m.filename.length)
    }
    return u
  }
  const makeChain = (list: Ltx23VerifiedModelAsset[]) =>
    list
      .map((m) => `dl ${m.folder} ${m.filename} "${shortUrl(m)}" ${m.expectedSizeBytes} "${m.expectedSha256 ?? ''}"`)
      .join('&&')

  const stream1 = big.length > 0 ? `(${makeChain(big)})&p1=$!;` : 'p1="";'
  const stream2 = small.length > 0 ? `(${makeChain(small)})&p2=$!;` : 'p2="";'

  const podTag = (options?.podId ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)
  const rawGlobalMount = options?.globalVolumeMountPath?.trim() ?? ''
  const globalMount =
    rawGlobalMount && /^\/[a-zA-Z0-9/_-]+$/.test(rawGlobalMount)
      ? rawGlobalMount.replace(/\/+$/, '')
      : null
  // Global Volume é object-storage FUSE (não POSIX lock): trava permanece sempre em /tmp no SSD local.
  const useSharedLock = Boolean(options?.sharedVolumeLock) && !globalMount
  const logPath =
    (useSharedLock || Boolean(globalMount)) && podTag
      ? `/tmp/atlas-ltx23-bootstrap-${podTag}.log`
      : LTX_2_3_BOOTSTRAP_LOG_PATH
  const partSuffix = useSharedLock && podTag ? `.${podTag}.part` : '.part'

  // Compacto (< 3900 chars em base64 + wrapper para todos os 5 modelos + SHA-256 sob teto RunPod de 4096 chars),
  // com trava atômica contra downloads duplicados e validação estrita:
  // tamanho EXATO em bytes + estrutura safetensors (JSON + data_offsets) + SHA-256 quando disponível.
  const lockSnippet = useSharedLock
    ? 'K="$M/.atlas_ltx23_dl.lock";w=0;while ! mkdir "$K" 2>/dev/null;do mt=$(stat -c%Y "$K" 2>/dev/null||echo 0);now=$(date +%s);if [ "$mt" -gt 0 ]&&[ $((now-mt)) -gt 900 ];then E STALE_LOCK_CLEARED;rmdir "$K" 2>/dev/null||rm -rf "$K" 2>/dev/null||true;continue;fi;E WAITING_SHARED_VOLUME_LOCK;w=$((w+1));[ $w -ge 180 ]&&{ E DOWNLOAD_ALREADY_RUNNING;exit 0; };sleep 5;done;trap \'rmdir "$K" 2>/dev/null||true\' EXIT;'
    : 'K=/tmp/atlas_ltx23_dl.lock;mkdir "$K" 2>/dev/null||{ E DOWNLOAD_ALREADY_RUNNING;exit 0; };trap \'rmdir "$K" 2>/dev/null||true\' EXIT;'

  if (globalMount) {
    return [
      `L=${logPath};U=https://huggingface.co;R=resolve/main;S=$R/split_files;G=${globalMount}/models;E(){ echo "[ATLAS-LTX23] $*">>"$L"; };`,
      'echo "[ATLAS-LTX23] EXEC_DOWNLOAD_START $(date -Is) GLOBAL_CACHE=$G">"$L";',
      'M="";for d in /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models /ComfyUI/models /opt/ComfyUI/models;do [ -d "$d" ]&&M="$d"&&break;done;',
      '[ -z "$M" ]&&E BOOTSTRAP_FAILED models_dir_not_found&&exit 1;',
      lockSnippet,
      'chk(){ python3 -c "import json,os,struct,sys;p,e=sys.argv[1],int(sys.argv[2]);s=os.stat(p).st_size;assert s==e;f=open(p,\'rb\');n=struct.unpack(\'<Q\',f.read(8))[0];assert 2<=n<1e8;h=json.loads(f.read(n));assert max((v[\'data_offsets\'][1] for k,v in h.items() if k!=\'__metadata__\'),default=-1)+8+n==s" "$1" "$2" 2>/dev/null; };',
      'okgv(){ sz=$(stat -L -c%s "$1" 2>/dev/null||echo 0);[ "$sz" -eq "$2" ]||return 1;{ ! command -v python3 >/dev/null||chk "$1" "$2"; }; };',
      'ok(){ [ ! -L "$1" ]||return 1;sz=$(stat -c%s "$1" 2>/dev/null||echo 0);[ "$sz" -eq "$2" ]||return 1;{ ! command -v python3 >/dev/null||chk "$1" "$2"; }||return 1;[ -z "$3" ]||! command -v sha256sum >/dev/null||[ "$(sha256sum "$1"|awk \'{print $1}\')" = "$3" ]; };',
      'A="-x16 -s16 -k4M --file-allocation=none --console-log-level=warn --summary-interval=0";',
      'CACHE=0;awk -v p="${G%/models}" \'$5==p{f=1} END{exit !f}\' /proc/self/mountinfo&&CACHE=1||E GLOBAL_CACHE_NOT_MOUNTED;',
      'cache(){ [ "$CACHE" -eq 1 ]||return 0;mkdir -p "$G/$1"||return 0;E "CACHING_TO_GLOBAL $1/$2";(cp -f "$f" "$g" 2>>"$L"&&[ "$(stat -L -c%s "$g" 2>/dev/null||echo 0)" -eq "$4" ]&&E "CACHED_TO_GLOBAL $1/$2"||E "CACHE_GLOBAL_FAILED $1/$2") </dev/null >/dev/null 2>&1 & };',
      `dl(){ mkdir -p "$M/$1";f="$M/$1/$2";g="$G/$1/$2";p="$f${partSuffix}";repair=0;case "$3" in */)u="$3$2";;*)u="$3";;esac;`,
      '[ -L "$f" ]&&rm -f "$f";',
      'if ok "$f" "$4" "$5";then E "REUSED_LOCAL $1/$2 ($sz)";if [ "$CACHE" -eq 1 ]&&! okgv "$g" "$4";then cache "$@";fi;return 0;fi;',
      'if [ "$CACHE" -eq 1 ]&&okgv "$g" "$4";then E "COPYING_FROM_GLOBAL $1/$2";rm -f "$p";to=240;[ "$4" -ge 10000000000 ]&&to=600;if command -v timeout >/dev/null;then timeout "$to" cp -f "$g" "$p" 2>>"$L";rc=$?;else cp -f "$g" "$p" 2>>"$L";rc=$?;fi;if [ "$rc" -eq 0 ]&&ok "$p" "$4" "$5";then mv -f "$p" "$f";E "COPIED_FROM_GLOBAL $1/$2 ($sz)";return 0;fi;rm -f "$p";repair=1;E "GLOBAL_COPY_FALLBACK_HF $1/$2 (rc=$rc)";fi;',
      'E "DOWNLOADING $1/$2";rm -f "$p";',
      'if command -v aria2c >/dev/null;then aria2c $A ${HF_TOKEN:+--header="Authorization: Bearer $HF_TOKEN"} -d "$M/$1" -o "$2' + partSuffix + '" "$u">>"$L" 2>&1;',
      'else curl -fL --retry 3 --retry-delay 2 -sS ${HF_TOKEN:+-H "Authorization: Bearer $HF_TOKEN"} "$u" -o "$p">>"$L" 2>&1;fi;',
      // Grava no Global Volume em segundo plano. CACHING/CACHED/CACHE_GLOBAL_FAILED deixam o Atlas esperar a cópia
      // terminar antes de desligar o Pod (senão o volume fica vazio e toda sessão baixa ~43 GB de novo).
      'if ok "$p" "$4" "$5";then mv -f "$p" "$f";if [ "$CACHE" -eq 1 ]&&{ [ "$repair" -eq 1 ]||! okgv "$g" "$4"; };then cache "$@";fi;E "VERIFIED_LOCAL $1/$2 ($sz)";return 0;fi;',
      'rm -f "$p";E "INTEGRITY_FAIL $1/$2 ($sz!=$4)";return 1;};',
      stream1,
      stream2,
      'r1=0;r2=0;[ -n "$p1" ]&&{ wait $p1;r1=$?; };[ -n "$p2" ]&&{ wait $p2;r2=$?; };',
      'if [ $r1 -eq 0 ]&&[ $r2 -eq 0 ];then E ALL_MODELS_READY;else E "BOOTSTRAP_FAILED r1=$r1 r2=$r2";fi',
    ].join(' ')
  }

  return [
    `L=${logPath};U=https://huggingface.co;R=resolve/main;S=$R/split_files;E(){ echo "[ATLAS-LTX23] $*">>"$L"; };`,
    'echo "[ATLAS-LTX23] EXEC_DOWNLOAD_START $(date -Is)">"$L";',
    'M="";for d in /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models /ComfyUI/models /opt/ComfyUI/models;do [ -d "$d" ]&&M="$d"&&break;done;',
    '[ -z "$M" ]&&E BOOTSTRAP_FAILED models_dir_not_found&&exit 1;',
    lockSnippet,
    'chk(){ python3 -c "import json,os,struct,sys;p,e=sys.argv[1],int(sys.argv[2]);s=os.stat(p).st_size;assert s==e;f=open(p,\'rb\');n=struct.unpack(\'<Q\',f.read(8))[0];assert 2<=n<1e8;h=json.loads(f.read(n));assert max((v[\'data_offsets\'][1] for k,v in h.items() if k!=\'__metadata__\'),default=-1)+8+n==s" "$1" "$2" 2>/dev/null; };',
    'ok(){ sz=$(stat -L -c%s "$1" 2>/dev/null||echo 0);[ "$sz" -eq "$2" ]||return 1;{ ! command -v python3 >/dev/null||chk "$1" "$2"; }||return 1;[ -z "$3" ]||! command -v sha256sum >/dev/null||[ "$(sha256sum "$1"|awk \'{print $1}\')" = "$3" ]; };',
    'A="-x16 -s16 -k4M --file-allocation=none --console-log-level=warn --summary-interval=0";',
    `dl(){ mkdir -p "$M/$1";f="$M/$1/$2";p="$f${partSuffix}";case "$3" in */)u="$3$2";;*)u="$3";;esac;`,
    'if ok "$f" "$4" "$5";then E "REUSED $1/$2 ($sz)";return 0;fi;',
    'E "DOWNLOADING $1/$2";rm -f "$p";',
    'if command -v aria2c >/dev/null;then aria2c $A ${HF_TOKEN:+--header="Authorization: Bearer $HF_TOKEN"} -d "$M/$1" -o "$2' + partSuffix + '" "$u">>"$L" 2>&1;',
    'else curl -fL --retry 3 --retry-delay 2 -sS ${HF_TOKEN:+-H "Authorization: Bearer $HF_TOKEN"} "$u" -o "$p">>"$L" 2>&1;fi;',
    'if ok "$p" "$4" "$5";then mv -f "$p" "$f";E "VERIFIED $1/$2 ($sz)";return 0;fi;',
    'rm -f "$p";E "INTEGRITY_FAIL $1/$2 ($sz!=$4)";return 1;};',
    stream1,
    stream2,
    'r1=0;r2=0;[ -n "$p1" ]&&{ wait $p1;r1=$?; };[ -n "$p2" ]&&{ wait $p2;r2=$?; };',
    'if [ $r1 -eq 0 ]&&[ $r2 -eq 0 ];then E ALL_MODELS_READY;else E "BOOTSTRAP_FAILED r1=$r1 r2=$r2";fi',
  ].join(' ')
}

export function findVerifiedLtxAssetByFilename(
  filename: string,
  preset: LtxPresetRuntimeId = 'ltx-2.3-hq-a',
): LtxVerifiedModelAsset | null {
  const clean = filename.trim().split(/[\\/]/).pop() ?? ''
  return getVerifiedLtxModelManifest(preset).find((item) => item.filename === clean) ?? null
}

export function findVerifiedLtx23AssetByFilename(filename: string): LtxVerifiedModelAsset | null {
  return findVerifiedLtxAssetByFilename(filename, 'ltx-2.3')
}

export type RankedRunpodPodCandidate = {
  id: string
  name: string
  status: string
  gpuType: string | null
  vramGb: number | null
  costPerHr: number | null
  dataCenterId: string | null
  image: string | null
  comfyUrl: string
  compat: LtxPodCompatibility
  score: number
  ltx23ReadyCached: boolean
  selectionReasons: string[]
}

function migrationRevisionNumber(name: string): number {
  const m = name.match(/migration[-_]?(\d+)/i)
  return m ? Number(m[1]) || 0 : 0
}

function inferVramFromGpuName(gpuType: string | null | undefined): number | null {
  if (!gpuType) return null
  if (/rtx\s*6000\s*ada|l40s?|a40|rtx\s*a6000|pro\s*5000/i.test(gpuType)) return 48
  if (/pro\s*4500|5090|5000\s*ada/i.test(gpuType)) return 32
  if (/a100|h100/i.test(gpuType)) return 80
  if (/4090|a5000|pro\s*4000|l4\b/i.test(gpuType)) return 24
  return null
}

/**
 * Detecta e ordena automaticamente todos os Pods RunPod existentes compatíveis com ComfyUI/LTX-2.3.
 * Considera: disponibilidade imediata (`RUNNING`), modelos LTX-2.3 já confirmados/indicados,
 * VRAM (≥ 16 GB mínimo, ≥ 24/32/48 GB preferenciais), custo/hora e lista opcional de Pods autorizados.
 * Nunca cria, exclui ou migra Pods.
 */
export function rankCompatibleRunpodPodsForLipsync(
  pods: RunpodPodSummary[],
  options: {
    catalog?: RunpodGpuCatalogEntry[]
    preferredPodId?: string | null
    authorizedPodIds?: string[] | null
    knownLtx23ReadyPodIds?: Iterable<string>
    maxCostPerHr?: number | null
    targetPreset?: LtxPresetRuntimeId
  } = {},
): RankedRunpodPodCandidate[] {
  const targetPreset = options.targetPreset ?? 'ltx-2.3-hq-a'
  const readySet = new Set(options.knownLtx23ReadyPodIds ?? [])
  const allowedSet =
    options.authorizedPodIds && options.authorizedPodIds.length > 0
      ? new Set(options.authorizedPodIds.map((id) => id.trim()).filter(Boolean))
      : null

  const ranked: RankedRunpodPodCandidate[] = []

  for (const pod of pods) {
    if (allowedSet && !allowedSet.has(pod.id)) continue
    const compat = assessLtxPodCompatibility(pod, options.catalog)
    if (!compat.canStart) continue

    const catalogHit = options.catalog?.find(
      (g) => g.id.toLowerCase() === (pod.gpuType ?? '').toLowerCase() || g.name.toLowerCase() === (pod.gpuType ?? '').toLowerCase(),
    )
    const hardware = resolveGpuHardwareProfile(
      pod.gpuType,
      catalogHit?.name ?? pod.gpuType,
      catalogHit?.memoryGb ?? compat.vramGb ?? inferVramFromGpuName(pod.gpuType),
    )
    const vramGb = hardware.vramGb
    // HQ-A (1600x896) exige mínimo obrigatório de 32 GB VRAM; Original (1280x704) exige >= 24 GB.
    // Sem lista fixa de GPUs: qualquer GPU NVIDIA tecnicamente elegível é aceita dentro do teto de US$ 1,11/h.
    const minVramGb = getWorkflowMinimumVramGb(targetPreset)
    const tech = assessGpuTechnicalEligibility(hardware, { workflowPreset: targetPreset, minVramGb })
    if (!tech.eligible) continue
    const effectiveMaxUsd = clampRunpodMaxUsdPerHour(options.maxCostPerHr ?? RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR)
    if (pod.costPerHr != null && pod.costPerHr > effectiveMaxUsd + 0.0001) {
      continue
    }

    const statusUpper = String(pod.status ?? '').toUpperCase()
    const reasons: string[] = []
    let score = 0

    if (statusUpper === 'RUNNING') {
      score += 250
      reasons.push('Já em execução (RUNNING)')
    } else if (statusUpper === 'STARTING' || statusUpper === 'PROVISIONING') {
      score += 180
      reasons.push(`Inicializando (${statusUpper})`)
    } else {
      score += 60
      reasons.push(`Pronto para ligar (${statusUpper})`)
    }

    const ltx23ReadyCached =
      readySet.has(pod.id) ||
      readySet.has(`${pod.id}:${targetPreset}`) ||
      readySet.has(`${pod.id}:ltx-2.3`) ||
      readySet.has(`${pod.id}:ltx-2.3-hq-a`) ||
      readySet.has(`${pod.id}:ltx-2.3-hq-b`) ||
      readySet.has(`${pod.id}:ltx-2.3-hq-c`)
    if (ltx23ReadyCached) {
      score += 200
      reasons.push(`Modelos LTX-2.3 previamente confirmados (${targetPreset.toUpperCase()})`)
    }

    if (options.preferredPodId && pod.id === options.preferredPodId) {
      score += 120
      reasons.push('Pod preferencial informado')
    }

    // Classificação inteligente por desempenho arquitetural, FP8 nativo, banda e folga de VRAM (>= 48 GB preferencial)
    if (hardware.computeTier === 'flagship') {
      score += 62
      reasons.push(`GPU alto desempenho (${pod.gpuType ?? 'flagship'})`)
    } else if (hardware.computeTier === 'high') {
      score += 52
      reasons.push(`GPU alto desempenho (${pod.gpuType ?? 'high'})`)
    } else if (hardware.computeTier === 'mid') {
      score += 30
      reasons.push(`GPU compatível (${pod.gpuType ?? 'mid'})`)
    } else if (hardware.computeTier === 'unknown') {
      score += 24
      reasons.push(`GPU nova sujeita a validação técnica (${pod.gpuType ?? 'n/d'})`)
    }
    if (hardware.supportsFp8Native === true) {
      score += 18
    }
    if (hardware.memoryBandwidthGbSec != null) {
      if (hardware.memoryBandwidthGbSec >= 900) score += 16
      else if (hardware.memoryBandwidthGbSec >= 800) score += 12
      else if (hardware.memoryBandwidthGbSec >= 650) score += 6
    }

    if (vramGb != null) {
      if (vramGb >= 80) score += 48
      else if (vramGb >= 48) score += 44
      else if (vramGb >= 32) score += 16
      else if (vramGb >= 24) score += 10
      reasons.push(`VRAM ${vramGb} GB`)
    }

    if (pod.costPerHr != null && pod.costPerHr > 0) {
      score += Math.max(0, Math.round((effectiveMaxUsd - pod.costPerHr) * 18))
      reasons.push(`US$ ${pod.costPerHr.toFixed(2)}/h`)
    }

    if (/comfyuiv0\.44|cuda12\.8/i.test(pod.image ?? '')) {
      score += 35
      reasons.push('Imagem oficial ComfyUI 0.44.0 / CUDA 12.8 compatível com LTX-2.3 e HQ-A')
    } else if (/comfyui:2\.1\./i.test(pod.image ?? '')) {
      score += 12
      reasons.push('Imagem LTX-2.3 clássica')
    }

    if (Array.isArray(pod.networkMounts) && pod.networkMounts.length > 0) {
      score += 30
      reasons.push('Network Volume persistente anexado')
    }

    const migRev = migrationRevisionNumber(pod.name)
    if (migRev > 0) {
      score += Math.min(10, migRev)
    }

    ranked.push({
      id: pod.id,
      name: pod.name,
      status: pod.status,
      gpuType: pod.gpuType ?? null,
      vramGb,
      costPerHr: pod.costPerHr ?? null,
      dataCenterId: pod.dataCenterId ?? null,
      image: pod.image ?? null,
      comfyUrl: pod.comfyProxyUrl || comfyRunpodProxyUrl(pod.id),
      compat,
      score,
      ltx23ReadyCached,
      selectionReasons: reasons,
    })
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      (a.costPerHr ?? 99) - (b.costPerHr ?? 99) ||
      (b.vramGb ?? 0) - (a.vramGb ?? 0),
  )

  return ranked
}
