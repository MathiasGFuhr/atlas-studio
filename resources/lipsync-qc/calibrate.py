"""Calibração do Atlas LipSync QC sobre performances reais + variações sintéticas (FFmpeg, sem tocar nos originais).

Uso:
  python -I calibrate.py <manifest.json> <pasta_saida> [--only ID[,ID]] [--variants a,b]

manifest.json: {"ffmpegPath": ..., "modelsDir": ..., "workerPath": ..., "workerPython": ...,
                "items": [{"id": "abba-V01-v1", "video": ..., "audio": ..., "otherAudio": ..., "label": "..."}]}

Variantes (sobre o ÁUDIO de referência; o vídeo nunca é alterado):
  correct          áudio correto
  shift+100/+200/+500/+1000  áudio atrasado N ms em relação ao vídeo (ffmpeg adelay)
  shift-200/-500   áudio adiantado N ms (atrim)
  other_scene      áudio de outra cena da mesma música
  silence_vocal    só para conferência: áudio de outra cena com voz (equivale a other_scene)
E sobre o VÍDEO (cópia temporária):
  frozen_mouth     congela a imagem (quadro inicial repetido) mantendo o áudio correto
"""

import json
import subprocess
import sys
from pathlib import Path

VARIANTS_DEFAULT = ["correct", "shift+100", "shift+200", "shift+500", "shift+1000", "shift-200", "shift-500", "other_scene", "frozen_mouth"]


def ff(ffmpeg, args):
    p = subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", *args], capture_output=True)
    if p.returncode != 0:
        raise RuntimeError(p.stderr.decode("utf-8", "replace")[-300:])


def build_variant(ffmpeg, item, variant, work: Path):
    video, audio = item["video"], item["audio"]
    if variant == "correct":
        return video, audio
    if variant.startswith("shift"):
        ms = int(variant[5:])
        target = work / f"{item['id']}_{variant}.wav"
        if ms > 0:
            ff(ffmpeg, ["-i", audio, "-af", f"adelay={ms}:all=1", str(target)])
        else:
            ff(ffmpeg, ["-i", audio, "-af", f"atrim=start={-ms / 1000},asetpts=PTS-STARTPTS", str(target)])
        return video, str(target)
    if variant == "other_scene":
        return video, item["otherAudio"]
    if variant == "frozen_mouth":
        target = work / f"{item['id']}_frozen.mp4"
        ff(ffmpeg, ["-i", video, "-vf", "select=eq(n\\,0),loop=loop=-1:size=1:start=0,setpts=N/24/TB", "-t", "8", "-an", "-r", "24", str(target)])
        return str(target), audio
    raise ValueError(variant)


def main():
    manifest = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    out_dir = Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    only = None
    variants = VARIANTS_DEFAULT
    args = sys.argv[3:]
    for i, a in enumerate(args):
        if a == "--only":
            only = set(args[i + 1].split(","))
        if a == "--variants":
            variants = args[i + 1].split(",")
    work = out_dir / "_variants"
    work.mkdir(exist_ok=True)
    for item in manifest["items"]:
        if only and item["id"] not in only:
            continue
        for variant in variants:
            target = out_dir / f"{item['id']}__{variant}.json"
            if target.exists():
                continue
            try:
                video, audio = build_variant(manifest["ffmpegPath"], item, variant, work)
            except Exception as exc:  # noqa: BLE001
                print(item["id"], variant, "variant_failed", exc, flush=True)
                continue
            req = {
                "videoPath": video,
                "referenceAudioPath": audio,
                "ffmpegPath": manifest["ffmpegPath"],
                "modelsDir": manifest["modelsDir"],
                "audioOverrideSource": manifest.get("audioOverrideSource"),
                "evidenceDir": str(work / f"{item['id']}_evidence") if variant == "correct" else None,
            }
            req_path = work / f"{item['id']}__{variant}.req.json"
            req_path.write_text(json.dumps(req), encoding="utf-8")
            p = subprocess.run([manifest["workerPython"], "-I", manifest["workerPath"], "--request", str(req_path), "--output", str(target)], capture_output=True)
            if p.returncode not in (0, 2):
                print(item["id"], variant, "worker_crash", p.stderr.decode("utf-8", "replace")[-300:], flush=True)
                continue
            res = json.loads(target.read_text(encoding="utf-8"))
            res["calibration"] = {"id": item["id"], "variant": variant, "label": item.get("label")}
            target.write_text(json.dumps(res, ensure_ascii=False), encoding="utf-8")
            print(item["id"], variant, res.get("status"), res.get("timingsSec"), flush=True)


if __name__ == "__main__":
    main()
