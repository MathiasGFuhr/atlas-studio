import type { ComfyApiWorkflow } from './comfy'

export type Ltx25ModelAsset = {
  id: string
  name: string
  folder: 'checkpoints' | 'diffusion_models' | 'loras' | 'text_encoders' | 'vae' | 'latent_upscale_models'
  filename: string
  hfRepo: string
  hfPath: string
  url: string
  gated: boolean
}

export type Ltx23ModelAsset = Ltx25ModelAsset

/**
 * Manifesto oficial dos 5 modelos públicos do LTX-2.3 (compartilhados entre `LTX-2.3 HQ-A` e `LTX-2.3 Original`).
 * Nenhum dos 5 arquivos exige licença gated nem HF_TOKEN obrigatório.
 */
export const LTX_2_3_MODEL_MANIFEST: readonly Ltx23ModelAsset[] = [
  {
    id: 'ltx23-ckpt-dev-fp8',
    name: 'LTX-2.3 22B Dev FP8 (Checkpoint + Video/Audio VAE)',
    folder: 'checkpoints',
    filename: 'ltx-2.3-22b-dev-fp8.safetensors',
    hfRepo: 'Lightricks/LTX-2.3-fp8',
    hfPath: 'ltx-2.3-22b-dev-fp8.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.3-fp8/resolve/main/ltx-2.3-22b-dev-fp8.safetensors',
    gated: false,
  },
  {
    id: 'ltx23-lora-distilled',
    name: 'LTX-2.3 22B Distilled 1.1 Dynamic LoRA (BF16)',
    folder: 'loras',
    filename: 'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    hfRepo: 'Comfy-Org/ltx-2.3',
    hfPath: 'split_files/loras/ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    url: 'https://huggingface.co/Comfy-Org/ltx-2.3/resolve/main/split_files/loras/ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    gated: false,
  },
  {
    id: 'ltx23-lora-gemma-abliterated',
    name: 'Gemma 3 12B IT Abliterated LoRA (Rank 64 BF16)',
    folder: 'loras',
    filename: 'gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
    hfRepo: 'Comfy-Org/ltx-2',
    hfPath: 'split_files/loras/gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
    url: 'https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/loras/gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
    gated: false,
  },
  {
    id: 'ltx23-text-encoder-gemma3',
    name: 'Gemma 3 12B IT FP4 Mixed Text Encoder',
    folder: 'text_encoders',
    filename: 'gemma_3_12B_it_fp4_mixed.safetensors',
    hfRepo: 'Comfy-Org/ltx-2',
    hfPath: 'split_files/text_encoders/gemma_3_12B_it_fp4_mixed.safetensors',
    url: 'https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/text_encoders/gemma_3_12B_it_fp4_mixed.safetensors',
    gated: false,
  },
  {
    id: 'ltx23-upscaler-spatial-x2',
    name: 'LTX-2.3 Spatial Latent Upscaler x2 (1.1)',
    folder: 'latent_upscale_models',
    filename: 'ltx-2.3-spatial-upscaler-x2-1.1.safetensors',
    hfRepo: 'Lightricks/LTX-2.3',
    hfPath: 'ltx-2.3-spatial-upscaler-x2-1.1.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.3/resolve/main/ltx-2.3-spatial-upscaler-x2-1.1.safetensors',
    gated: false,
  },
] as const

/** Alias de compatibilidade — aponta para o manifesto oficial LTX-2.3 (LTX-2.5 removido do sistema). */
export const LTX_2_5_MODEL_MANIFEST: readonly Ltx25ModelAsset[] = LTX_2_3_MODEL_MANIFEST

export type ComfyEnsureModelsResult = {
  ok: boolean
  alreadyPresent: number
  queued: number
  total: number
  missing: string[]
  message: string
}

/** Detecta se o workflow ativo usa os pesos oficiais do LTX-2.3 (HQ-A, Original ou JSON compatível). */
export function isLtx23Workflow(workflow: ComfyApiWorkflow | null | undefined): boolean {
  if (!workflow) return false
  for (const node of Object.values(workflow)) {
    for (const val of Object.values(node?.inputs ?? {})) {
      if (typeof val === 'string' && /ltx[-_]2\.3[-_]/i.test(val)) return true
    }
  }
  return false
}

/** Alias de compatibilidade apontando para `isLtx23Workflow` (LTX-2.5 removido do sistema). */
export function isLtx25Workflow(workflow: ComfyApiWorkflow | null | undefined): boolean {
  return isLtx23Workflow(workflow)
}

/**
 * Gera o Container Start Command pronto para colar no Template do RunPod (HF_TOKEN opcional).
 * Baixa todos os 5 modelos públicos do LTX-2.3 em segundo plano para a pasta `models/` real do container
 * (`/workspace/runpod-slim/ComfyUI/models`, `/workspace/ComfyUI/models` ou `/ComfyUI/models`)
 * sem bloquear nem sobrescrever o `/start.sh` original do template.
 */
export function buildLtx23RunpodStartCommand(): string {
  const downloads = LTX_2_3_MODEL_MANIFEST.map(
    (item) => `dl ${item.folder} ${item.filename} ${item.url}`,
  ).join(' && ')

  const inner = [
    '(for i in $(seq 1 90); do for d in /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models /ComfyUI/models /opt/ComfyUI/models; do [ -d "$d" ] && M="$d" && break 2; done; sleep 2; done;',
    '[ -n "$M" ] && dl(){ mkdir -p "$M/$1"; f="$M/$1/$2"; [ -s "$f" ] && return 0; echo "[LTX-2.3] Baixando $2...";',
    'H=""; [ -n "$HF_TOKEN" ] && H="Authorization: Bearer $HF_TOKEN";',
    'if command -v aria2c >/dev/null 2>&1; then if [ -n "$H" ]; then aria2c -x 16 -s 16 --console-log-level=warn --header="$H" -d "$M/$1" -o "$2.part" "$3"; else aria2c -x 16 -s 16 --console-log-level=warn -d "$M/$1" -o "$2.part" "$3"; fi && mv "$f.part" "$f";',
    'else if [ -n "$H" ]; then curl -fL --retry 3 -H "$H" "$3" -o "$f.part"; else curl -fL --retry 3 "$3" -o "$f.part"; fi && mv "$f.part" "$f"; fi; };',
    `${downloads} && echo "[LTX-2.3] 5/5 modelos prontos!") >/workspace/ltx23-auto.log 2>&1 &`,
    'for s in /start.sh /entrypoint.sh /init; do [ -x "$s" ] && exec "$s"; done; exec bash -lc "sleep infinity"',
  ].join(' ')

  return `bash -c '${inner}'`
}

/** Alias de compatibilidade apontando para `buildLtx23RunpodStartCommand`. */
export const buildLtx25RunpodStartCommand = buildLtx23RunpodStartCommand
