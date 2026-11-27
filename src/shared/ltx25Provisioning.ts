import type { ComfyApiWorkflow } from './comfy'

export type Ltx25ModelAsset = {
  id: string
  name: string
  folder: 'diffusion_models' | 'text_encoders' | 'vae' | 'latent_upscale_models'
  filename: string
  hfRepo: string
  hfPath: string
  url: string
  gated: boolean
}

export const LTX_2_5_MODEL_MANIFEST: readonly Ltx25ModelAsset[] = [
  {
    id: 'ltx25-transformer-int8',
    name: 'LTX 2.5 22B Distilled Transformer (INT8 ConvRot)',
    folder: 'diffusion_models',
    filename: 'ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors',
    gated: true,
  },
  {
    id: 'ltx25-gemma4-12b-int8',
    name: 'Gemma 4 12B Text Encoder LTX 2.5 (INT8 ConvRot)',
    folder: 'text_encoders',
    filename: 'gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors',
    gated: true,
  },
  {
    id: 'ltx25-video-vae',
    name: 'LTX 2.5 Video VAE (BF16)',
    folder: 'vae',
    filename: 'ltx-2.5-video-vae-bf16.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'vae/ltx-2.5-video-vae-bf16.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/vae/ltx-2.5-video-vae-bf16.safetensors',
    gated: true,
  },
  {
    id: 'ltx25-audio-vae',
    name: 'LTX 2.5 Audio VAE (BF16)',
    folder: 'vae',
    filename: 'ltx-2.5-audio-vae-bf16.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'vae/ltx-2.5-audio-vae-bf16.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/vae/ltx-2.5-audio-vae-bf16.safetensors',
    gated: true,
  },
  {
    id: 'ltx25-spatial-upscaler',
    name: 'LTX 2.5 Latent Spatial Upscaler x2 (BF16)',
    folder: 'latent_upscale_models',
    filename: 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors',
    hfRepo: 'Lightricks/LTX-2.5',
    hfPath: 'latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors',
    url: 'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors',
    gated: true,
  },
  {
    id: 'ltx25-gemma4-e2b-int8',
    name: 'Gemma 4 E2B IT Text Encoder (INT8 ConvRot)',
    folder: 'text_encoders',
    filename: 'gemma4_e2b_it_int8_convrot.safetensors',
    hfRepo: 'Comfy-Org/gemma-4',
    hfPath: 'text_encoders/gemma4_e2b_it_int8_convrot.safetensors',
    url: 'https://huggingface.co/Comfy-Org/gemma-4/resolve/main/text_encoders/gemma4_e2b_it_int8_convrot.safetensors',
    gated: false,
  },
] as const

export type ComfyEnsureModelsResult = {
  ok: boolean
  alreadyPresent: number
  queued: number
  total: number
  missing: string[]
  message: string
}

/** Detecta se o workflow ativo usa os pesos do LTX 2.5 (preset nativo ou JSON personalizado). */
export function isLtx25Workflow(workflow: ComfyApiWorkflow | null | undefined): boolean {
  if (!workflow) return false
  for (const node of Object.values(workflow)) {
    for (const val of Object.values(node?.inputs ?? {})) {
      if (typeof val === 'string' && /ltx-2\.5-/i.test(val)) return true
    }
  }
  return false
}

/**
 * Gera o Container Start Command pronto para colar no Template do RunPod (com variável `HF_TOKEN`).
 * Baixa todos os 6 modelos do LTX 2.5 em segundo plano para a pasta `models/` real do container
 * (`/workspace/runpod-slim/ComfyUI/models`, `/workspace/ComfyUI/models` ou `/ComfyUI/models`)
 * sem bloquear nem sobrescrever o `/start.sh` original do template.
 */
export function buildLtx25RunpodStartCommand(): string {
  const downloads = LTX_2_5_MODEL_MANIFEST.map(
    (item) => `dl ${item.folder} ${item.filename} ${item.url}`,
  ).join(' && ')

  const inner = [
    '(for i in $(seq 1 90); do for d in /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models /ComfyUI/models /opt/ComfyUI/models; do [ -d "$d" ] && M="$d" && break 2; done; sleep 2; done;',
    '[ -n "$M" ] && dl(){ mkdir -p "$M/$1"; f="$M/$1/$2"; [ -s "$f" ] && return 0; echo "[LTX-2.5] Baixando $2...";',
    'if command -v aria2c >/dev/null 2>&1; then aria2c -x 16 -s 16 --console-log-level=warn --header="Authorization: Bearer $HF_TOKEN" -d "$M/$1" -o "$2.part" "$3" && mv "$f.part" "$f";',
    'else curl -fL --retry 3 -H "Authorization: Bearer $HF_TOKEN" "$3" -o "$f.part" && mv "$f.part" "$f"; fi; };',
    `${downloads} && echo "[LTX-2.5] 6/6 modelos prontos!") >/workspace/ltx25-auto.log 2>&1 &`,
    'for s in /start.sh /entrypoint.sh /init; do [ -x "$s" ] && exec "$s"; done; exec bash -lc "sleep infinity"',
  ].join(' ')

  return `bash -c '${inner}'`
}
