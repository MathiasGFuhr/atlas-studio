"""
Animatic v2 de "A Primeira Nota": quadros-chave reais + movimento de câmera + trilha provisória + final do logo.

Não é o filme final (o movimento real virá do Veo); serve para avaliar ritmo, cortes, cor e emoção.
Movimento por transformação afim com subpixel (sem o tremor do zoompan), transições sincronizadas à trilha,
grão e vinheta uniformes, e o ato final vindo dos quadros renderizados de endCardComposition.ts.

Uso: python -I build_animatic.py <plano.json>
plano.json: { "out": "...mp4", "audio": "...wav", "endcard_frames": "dir", "shots": [
  { "img": "...png", "t0": 0, "t1": 3, "z0": 1.0, "z1": 1.08, "cx0": 0.5, "cy0": 0.5, "cx1": 0.5, "cy1": 0.5,
    "in": "cut" | "fade:0.6" | "flash:0.25" } ], "outro_line_from": 18.9 }
"""
import json
import os
import subprocess
import sys
import numpy as np
from PIL import Image

W, H, FPS = 1920, 1080, 24
FF = r"C:\Projetos\AtlasStudio\node_modules\ffmpeg-static\ffmpeg.exe"
RNG = np.random.default_rng(7)


def load(path, cache={}):
    if path not in cache:
        im = Image.open(path).convert("RGB")
        scale = 2880 / im.width
        cache[path] = im.resize((2880, round(im.height * scale)), Image.Resampling.LANCZOS)
    return cache[path]


def ease(x):
    return x * x * (3 - 2 * x)


def frame_of(shot, t):
    im = load(shot["img"])
    k = ease(min(1, max(0, (t - shot["t0"]) / max(1e-6, shot["t1"] - shot["t0"]))))
    z = shot.get("z0", 1.0) + (shot.get("z1", 1.08) - shot.get("z0", 1.0)) * k
    cx = shot.get("cx0", 0.5) + (shot.get("cx1", 0.5) - shot.get("cx0", 0.5)) * k
    cy = shot.get("cy0", 0.5) + (shot.get("cy1", 0.5) - shot.get("cy0", 0.5)) * k
    # janela 16:9 cobrindo a imagem, com zoom z e centro (cx, cy) normalizados
    base = min(im.width / W, im.height / H)
    ww, hh = W * base / z, H * base / z
    x0 = min(max(0, cx * im.width - ww / 2), im.width - ww)
    y0 = min(max(0, cy * im.height - hh / 2), im.height - hh)
    sx = ww / W
    sy = hh / H
    out = im.transform((W, H), Image.Transform.AFFINE, (sx, 0, x0, 0, sy, y0), resample=Image.Resampling.BICUBIC)
    return np.asarray(out).astype(np.float32) / 255.0


def grade(img, t):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    if not hasattr(grade, "vig"):
        d = np.sqrt(((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2)
        grade.vig = (1 - 0.42 * np.clip(d - 0.35, 0, None) ** 1.4)[..., None]
    out = img * grade.vig
    # pretos levantados para a noite profunda da marca (#030809)
    night = np.array([3, 8, 9], dtype=np.float32) / 255.0
    out = night + out * (1 - night)
    grain = RNG.normal(0, 0.018, (H // 2, W // 2, 1)).astype(np.float32)
    grain = np.repeat(np.repeat(grain, 2, 0), 2, 1)
    lum = out.mean(axis=2, keepdims=True)
    out = out + grain * (0.35 + 0.65 * (1 - lum))
    return np.clip(out, 0, 1)


def flare_line(img, k, y_frac=0.43):
    """Fim do S6: a imagem escurece e um flare anamórfico vira a linha dourada do ato final."""
    y = int(H * y_frac)
    yy = np.arange(H, dtype=np.float32)[:, None, None]
    core = np.exp(-((yy - y) / (1.2 + 30 * (1 - k))) ** 2)
    glow = np.exp(-((yy - y) / (6 + 140 * (1 - k))) ** 2)
    xx = np.arange(W, dtype=np.float32)[None, :, None]
    span = np.exp(-((xx - W / 2) / (W * (0.25 + 0.6 * k))) ** 4)
    gold = np.array([0.90, 0.78, 0.53], dtype=np.float32)
    ivory = np.array([1.0, 0.95, 0.82], dtype=np.float32)
    dark = img * (1 - 0.97 * k)
    return np.clip(dark + (core * ivory * 0.9 + glow * gold * 0.35) * span * min(1, k * 1.6), 0, 1)


def main(plan_path):
    plan = json.load(open(plan_path, encoding="utf-8"))
    shots = plan["shots"]
    end_dir = plan["endcard_frames"]
    total = plan.get("duration", 24.0)
    end_start = plan.get("endcard_start", 19.5)
    line_from = plan.get("outro_line_from", end_start - 0.6)
    tmp = os.path.splitext(plan["out"])[0] + "_video.mp4"
    proc = subprocess.Popen(
        [FF, "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
         "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", tmp],
        stdin=subprocess.PIPE,
    )
    n = int(round(total * FPS))
    for i in range(n):
        t = i / FPS
        if t >= end_start:
            j = i - int(round(end_start * FPS))
            p = os.path.join(end_dir, f"f_{j:04d}.png")
            if not os.path.exists(p):
                p = os.path.join(end_dir, sorted(f for f in os.listdir(end_dir) if f.endswith(".png"))[-1])
            frame = np.asarray(Image.open(p).convert("RGB")).astype(np.float32) / 255.0
            proc.stdin.write((frame * 255 + 0.5).astype(np.uint8).tobytes())
            continue
        cur = max((s for s in shots if s["t0"] <= t), key=lambda s: s["t0"])
        img = frame_of(cur, t)
        kind = cur.get("in", "cut")
        prev = [s for s in shots if s["t0"] < cur["t0"]]
        if kind.startswith("fade") and prev:
            d = float(kind.split(":")[1])
            k = (t - cur["t0"]) / d
            if k < 1:
                img = frame_of(prev[-1], t) * (1 - ease(k)) + img * ease(k)
        elif kind.startswith("flash"):
            d = float(kind.split(":")[1])
            k = (t - cur["t0"]) / d
            if k < 1:
                img = np.clip(img + (1 - k) ** 2 * np.array([0.95, 0.82, 0.55], dtype=np.float32) * 0.85, 0, 1)
        if cur.get("fade_from_black"):
            img = img * ease(min(1, (t - cur["t0"]) / cur["fade_from_black"]))
        img = grade(img, t)
        if t >= line_from:
            img = flare_line(img, ease(min(1, (t - line_from) / (end_start - line_from))), plan.get("line_y", 0.43))
        proc.stdin.write((img * 255 + 0.5).astype(np.uint8).tobytes())
        if i % 48 == 0:
            print(f"{t:5.1f}s", flush=True)
    proc.stdin.close()
    proc.wait()
    subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-y", "-i", tmp, "-i", plan["audio"], "-map", "0:v", "-map",
                    "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-shortest", "-movflags", "+faststart",
                    plan["out"]], check=True)
    os.remove(tmp)
    print("ok", plan["out"])


if __name__ == "__main__":
    main(sys.argv[1])
