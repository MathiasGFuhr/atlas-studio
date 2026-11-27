#!/usr/bin/env bash
# Atlas Studio — Auto-download idempotente dos 6 modelos do LTX 2.5 no RunPod
# Requer a variável de ambiente HF_TOKEN configurada no Pod/Template (licença Lightricks/LTX-2.5 aceita).
# Uso em Container Start Command do RunPod:
#   bash /workspace/download-ltx-2.5-models.sh & exec /start.sh

set -euo pipefail

if [ -z "${HF_TOKEN:-}" ]; then
  echo "[LTX-2.5] ERRO: defina a variável de ambiente HF_TOKEN no RunPod." >&2
  exit 1
fi

MODELS_DIR=""
for _ in $(seq 1 90); do
  for candidate in \
    /workspace/runpod-slim/ComfyUI/models \
    /workspace/ComfyUI/models \
    /ComfyUI/models \
    /opt/ComfyUI/models; do
    if [ -d "$candidate" ]; then
      MODELS_DIR="$candidate"
      break 2
    fi
  done
  sleep 2
done

if [ -z "$MODELS_DIR" ]; then
  echo "[LTX-2.5] ERRO: pasta ComfyUI/models não encontrada após 180s." >&2
  exit 1
fi

echo "[LTX-2.5] Pasta de modelos detectada: $MODELS_DIR"

download_model() {
  local folder="$1"
  local filename="$2"
  local url="$3"
  local target_dir="$MODELS_DIR/$folder"
  local dest="$target_dir/$filename"

  mkdir -p "$target_dir"
  if [ -s "$dest" ]; then
    echo "[LTX-2.5] OK (já existe): $folder/$filename"
    return 0
  fi

  echo "[LTX-2.5] Baixando: $folder/$filename ..."
  rm -f "$dest.part"
  if command -v aria2c >/dev/null 2>&1; then
    aria2c -x 16 -s 16 --console-log-level=warn \
      --header="Authorization: Bearer $HF_TOKEN" \
      -d "$target_dir" -o "$filename.part" "$url"
  else
    curl -fL --retry 3 -H "Authorization: Bearer $HF_TOKEN" "$url" -o "$dest.part"
  fi
  mv "$dest.part" "$dest"
  echo "[LTX-2.5] Concluído: $folder/$filename"
}

download_model "diffusion_models" \
  "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors" \
  "https://huggingface.co/Lightricks/LTX-2.5/resolve/main/diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors"

download_model "text_encoders" \
  "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors" \
  "https://huggingface.co/Lightricks/LTX-2.5/resolve/main/text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors"

download_model "vae" \
  "ltx-2.5-video-vae-bf16.safetensors" \
  "https://huggingface.co/Lightricks/LTX-2.5/resolve/main/vae/ltx-2.5-video-vae-bf16.safetensors"

download_model "vae" \
  "ltx-2.5-audio-vae-bf16.safetensors" \
  "https://huggingface.co/Lightricks/LTX-2.5/resolve/main/vae/ltx-2.5-audio-vae-bf16.safetensors"

download_model "latent_upscale_models" \
  "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors" \
  "https://huggingface.co/Lightricks/LTX-2.5/resolve/main/latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors"

download_model "text_encoders" \
  "gemma4_e2b_it_int8_convrot.safetensors" \
  "https://huggingface.co/Comfy-Org/gemma-4/resolve/main/text_encoders/gemma4_e2b_it_int8_convrot.safetensors"

echo "[LTX-2.5] Todos os 6 modelos estão instalados em $MODELS_DIR!"
