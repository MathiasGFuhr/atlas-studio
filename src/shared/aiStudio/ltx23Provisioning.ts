import { comfyRunpodProxyUrl } from '../comfy'
import type { RunpodGpuCatalogEntry, RunpodPodSummary } from '../runpod'
import { assessLtxPodCompatibility, type LtxPodCompatibility } from '../runpodLtxCompat'

/**
 * Manifesto verificado de modelos oficiais do workflow LTX-2.3 IA2V (`ltx-2.3-ia2v.api.json`).
 * Fontes estritamente limitadas aos repositórios oficiais `Lightricks/*` e `Comfy-Org/*` no Hugging Face.
 */
export type Ltx23VerifiedModelAsset = {
  id: string
  role: 'checkpoint' | 'lora' | 'text_encoder' | 'upscaler' | 'vae'
  name: string
  folder: 'checkpoints' | 'loras' | 'text_encoders' | 'latent_upscale_models' | 'vae'
  filename: string
  hfRepo: string
  hfPath: string
  url: string
  expectedSizeBytes: number
  verifiedSource: 'Lightricks' | 'Comfy-Org'
  gated: boolean
}

export const LTX_2_3_VERIFIED_MODEL_MANIFEST: readonly Ltx23VerifiedModelAsset[] = [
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
    verifiedSource: 'Lightricks',
    gated: false,
  },
] as const

const VERIFIED_HF_PREFIXES = [
  'https://huggingface.co/Lightricks/',
  'https://huggingface.co/Comfy-Org/',
] as const

/** Permite downloads exclusivamente de fontes oficiais verificadas (`Lightricks/*` e `Comfy-Org/*`). */
export function isVerifiedLtx23ModelUrl(url: string): boolean {
  const trimmed = url.trim()
  return VERIFIED_HF_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
}

export function findVerifiedLtx23AssetByFilename(filename: string): Ltx23VerifiedModelAsset | null {
  const clean = filename.trim().split(/[\\/]/).pop() ?? ''
  return LTX_2_3_VERIFIED_MODEL_MANIFEST.find((item) => item.filename === clean) ?? null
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
  } = {},
): RankedRunpodPodCandidate[] {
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

    const vramGb = compat.vramGb ?? inferVramFromGpuName(pod.gpuType)
    if (vramGb != null && vramGb < 16) continue
    if (options.maxCostPerHr != null && pod.costPerHr != null && pod.costPerHr > options.maxCostPerHr) {
      continue
    }

    const statusUpper = String(pod.status ?? '').toUpperCase()
    const gpuBlob = `${pod.name} ${pod.gpuType ?? ''} ${pod.image ?? ''}`.toLowerCase()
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

    const ltx23ReadyCached = readySet.has(pod.id)
    if (ltx23ReadyCached) {
      score += 200
      reasons.push('Modelos LTX-2.3 previamente confirmados')
    }

    if (options.preferredPodId && pod.id === options.preferredPodId) {
      score += 120
      reasons.push('Pod preferencial informado')
    }

    // Prioriza família Blackwell 32 GB (menor custo/h e ambiente LTX-2.3 original), mantendo 48 GB (RTX 6000 Ada / L40S) como alternativas imediatas.
    if (/rtx\s*pro\s*4500|blackwell/i.test(gpuBlob)) {
      score += 75
      reasons.push('GPU primária RTX PRO 4500 Blackwell (32 GB)')
    } else if (/rtx\s*6000\s*ada/i.test(gpuBlob)) {
      score += 55
      reasons.push('GPU alternativa autorizada RTX 6000 Ada (48 GB)')
    } else if (/l40s\b/i.test(gpuBlob)) {
      score += 45
      reasons.push('GPU alternativa autorizada L40S (48 GB)')
    } else if (/l40\b|a100|h100|a6000/i.test(gpuBlob)) {
      score += 35
      reasons.push(`GPU compatível (${pod.gpuType ?? 'n/d'})`)
    }

    if (vramGb != null) {
      if (vramGb >= 48) score += 28
      else if (vramGb >= 32) score += 24
      else if (vramGb >= 24) score += 16
      reasons.push(`VRAM ${vramGb} GB`)
    }

    if (pod.costPerHr != null && pod.costPerHr > 0) {
      score += Math.max(0, Math.round((2.5 - pod.costPerHr) * 20))
      reasons.push(`US$ ${pod.costPerHr.toFixed(2)}/h`)
    }

    if (/comfyui:2\.1\./i.test(pod.image ?? '')) {
      score += 12
      reasons.push('Imagem LTX-2.3 clássica')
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
