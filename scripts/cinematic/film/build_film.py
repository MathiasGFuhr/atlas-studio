"""
Montagem do filme "A Primeira Nota" (24 s, 24 fps): clipes do Veo + composição do logo + trilha original.

Cada plano aceita uma fonte de vídeo (com ponto de entrada e velocidade) ou uma imagem (movimento afim). Todos
passam pela mesma correção (pretos na noite da marca, vinheta, grão de 35 mm, halation leve), para continuidade.
Transições: corte, dissolve, flash dourado (sincronizado a impactos da trilha) e o flare final que vira a linha do
logo. O ato final vem dos quadros renderizados de endCardComposition.ts.

Uso: python -I build_film.py <edl.json>
EDL: {
  "out": "...mp4", "master_out": "...mov" (opcional, ProRes 422 HQ), "audio": "...wav",
  "endcard_frames": "dir", "endcard_start": 19.5, "duration": 24.0, "line_from": 18.85, "line_y": 0.371,
  "shots": [ { "id": "S1", "video": "...mp4", "src_in": 0.4, "speed": 0.75, "t0": 0, "t1": 3,
               "z0": 1.0, "z1": 1.05, "cx0": .5, "cy0": .5, "cx1": .5, "cy1": .5, "in": "cut|fade:0.5|flash:0.15" } ]
}
"""
import json
import os
import subprocess
import sys
import numpy as np
from PIL import Image, ImageFilter

W, H, FPS = 1920, 1080, 24
FF = r"C:\Projetos\AtlasStudio\node_modules\ffmpeg-static\ffmpeg.exe"
RNG = np.random.default_rng(11)
APP_BG = np.array([13, 18, 24], dtype=np.float32) / 255.0


def ease(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


class VideoSource:
    """Lê quadros em sequência de um clipe, já reamostrados para 24 fps na velocidade pedida."""

    def __init__(self, path, src_in, speed, max_frames):
        # setpts antes do fps: speed < 1 desacelera (quadros repetidos/misturados por minterpolate leve)
        vf = [f"setpts=PTS/{speed}"]
        if speed < 0.999:
            vf.append(f"minterpolate=fps={FPS}:mi_mode=blend")
        vf += [f"fps={FPS}", f"scale={W * 3 // 2}:{H * 3 // 2}:flags=lanczos"]
        self.proc = subprocess.Popen(
            [FF, "-hide_banner", "-loglevel", "error", "-ss", str(src_in), "-i", path, "-vf", ",".join(vf),
             "-frames:v", str(max_frames), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            stdout=subprocess.PIPE,
        )
        self.size = (W * 3 // 2, H * 3 // 2)
        self.last = None

    def next(self):
        n = self.size[0] * self.size[1] * 3
        buf = self.proc.stdout.read(n)
        if len(buf) == n:
            self.last = Image.frombuffer("RGB", self.size, buf, "raw", "RGB", 0, 1)
        return self.last


class StillSource:
    def __init__(self, path):
        im = Image.open(path).convert("RGB")
        s = 2880 / im.width
        self.img = im.resize((2880, round(im.height * s)), Image.Resampling.LANCZOS)

    def next(self):
        return self.img


def frame_from(img, shot, t):
    k = ease((t - shot["t0"]) / max(1e-6, shot["t1"] - shot["t0"]))
    z = shot.get("z0", 1.0) + (shot.get("z1", 1.0) - shot.get("z0", 1.0)) * k
    cx = shot.get("cx0", 0.5) + (shot.get("cx1", 0.5) - shot.get("cx0", 0.5)) * k
    cy = shot.get("cy0", 0.5) + (shot.get("cy1", 0.5) - shot.get("cy0", 0.5)) * k
    base = min(img.width / W, img.height / H)
    ww, hh = W * base / z, H * base / z
    x0 = min(max(0, cx * img.width - ww / 2), img.width - ww)
    y0 = min(max(0, cy * img.height - hh / 2), img.height - hh)
    out = img.transform((W, H), Image.Transform.AFFINE, (ww / W, 0, x0, 0, hh / H, y0), resample=Image.Resampling.BICUBIC)
    return np.asarray(out).astype(np.float32) / 255.0


class Grade:
    def __init__(self):
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        d = np.sqrt(((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2)
        self.vig = (1 - 0.40 * np.clip(d - 0.38, 0, None) ** 1.4)[..., None]
        self.night = np.array([3, 8, 9], dtype=np.float32) / 255.0

    def __call__(self, img, shot):
        g = shot.get("grade", {})
        out = img
        # equilíbrio por plano (ganho e temperatura) para casar planos vindos de gerações diferentes
        gain = np.array(g.get("gain", [1.0, 1.0, 1.0]), dtype=np.float32)
        out = np.clip(out * gain, 0, 1)
        if g.get("contrast"):
            c = g["contrast"]
            out = np.clip((out - 0.5) * c + 0.5, 0, 1)
        # halation: brilho quente em volta das altas luzes
        lum = out.mean(axis=2)
        hi = np.clip((lum - 0.72) / 0.28, 0, 1)
        if hi.max() > 0:
            small = Image.fromarray((hi * 255).astype(np.uint8)).resize((W // 8, H // 8)).filter(ImageFilter.GaussianBlur(3))
            halo = np.asarray(small.resize((W, H), Image.Resampling.BILINEAR)).astype(np.float32)[..., None] / 255.0
            out = np.clip(out + halo * np.array([0.10, 0.055, 0.02], dtype=np.float32), 0, 1)
        out = out * self.vig
        out = self.night + out * (1 - self.night)
        grain = RNG.normal(0, 0.016, (H // 2, W // 2, 1)).astype(np.float32)
        grain = np.repeat(np.repeat(grain, 2, 0), 2, 1)
        lum = out.mean(axis=2, keepdims=True)
        return np.clip(out + grain * (0.35 + 0.65 * (1 - lum)), 0, 1)


def flare_line(img, k, y_frac):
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


def main(edl_path):
    edl = json.load(open(edl_path, encoding="utf-8"))
    shots = edl["shots"]
    total = edl.get("duration", 24.0)
    end_start = edl.get("endcard_start", 19.5)
    line_from = edl.get("line_from", end_start - 0.65)
    line_y = edl.get("line_y", 0.371)
    end_dir = edl["endcard_frames"]
    grade = Grade()
    sources = {}

    def source(shot):
        if shot["id"] not in sources:
            if shot.get("video"):
                frames = int((shot["t1"] - shot["t0"] + 2.0) * FPS)
                sources[shot["id"]] = VideoSource(shot["video"], shot.get("src_in", 0.0), shot.get("speed", 1.0), frames)
            else:
                sources[shot["id"]] = StillSource(shot["img"])
        return sources[shot["id"]]

    tmp = os.path.splitext(edl["out"])[0] + "_video.mp4"
    enc = [FF, "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
           "-r", str(FPS), "-i", "-"]
    master = edl.get("master_out")
    if master:
        enc += ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le", os.path.splitext(master)[0] + "_video.mov"]
    else:
        enc += ["-c:v", "libx264", "-preset", "slow", "-crf", "14", "-pix_fmt", "yuv420p", tmp]
    vertical = edl.get("aspect") == "9:16"
    if vertical:
        enc[enc.index("-s") + 1] = "1080x1920"
    proc = subprocess.Popen(enc, stdin=subprocess.PIPE)

    def emit(arr_u8, shot=None):
        if not vertical:
            proc.stdin.write(arr_u8.tobytes())
            return
        if arr_u8.shape[0] == 1920:  # quadro já vertical (final nativo 9:16)
            proc.stdin.write(arr_u8.tobytes())
            return
        cw = round(H * 9 / 16)
        cx = (shot or {}).get("vx", 0.5) * W
        x0 = int(min(max(0, cx - cw / 2), W - cw))
        crop = Image.fromarray(arr_u8[:, x0:x0 + cw]).resize((1080, 1920), Image.Resampling.LANCZOS)
        proc.stdin.write(np.asarray(crop).tobytes())
    n = int(round(total * FPS))
    for i in range(n):
        t = i / FPS
        if t >= end_start:
            j = i - int(round(end_start * FPS))
            p = os.path.join(end_dir, f"f_{j:04d}.png")
            if not os.path.exists(p):
                p = os.path.join(end_dir, sorted(f for f in os.listdir(end_dir) if f.startswith("f_"))[-1])
            emit(np.asarray(Image.open(p).convert("RGB")))
            continue
        cur = max((s for s in shots if s["t0"] <= t), key=lambda s: s["t0"])
        img = frame_from(source(cur).next(), cur, t)
        img = grade(img, cur)
        kind = cur.get("in", "cut")
        prev = [s for s in shots if s["t0"] < cur["t0"]]
        if kind.startswith("fade") and prev:
            d = float(kind.split(":")[1])
            k = (t - cur["t0"]) / d
            if k < 1:
                p_img = grade(frame_from(source(prev[-1]).next(), prev[-1], t), prev[-1])
                img = p_img * (1 - ease(k)) + img * ease(k)
        elif kind.startswith("flash"):
            d = float(kind.split(":")[1])
            k = (t - cur["t0"]) / d
            if k < 1:
                img = np.clip(img + (1 - k) ** 2 * np.array([0.95, 0.82, 0.55], dtype=np.float32) * 0.85, 0, 1)
        if cur.get("fade_from_black"):
            # nasce da cor de fundo da janela do app (#0D1218), nunca do preto: sem flash na abertura
            k = ease((t - cur["t0"]) / cur["fade_from_black"])
            img = APP_BG * (1 - k) + img * k
        if t >= line_from:
            img = flare_line(img, ease((t - line_from) / (end_start - line_from)), line_y)
        emit((img * 255 + 0.5).astype(np.uint8), cur)
        if i % 48 == 0:
            print(f"{t:5.1f}s", flush=True)
    proc.stdin.close()
    proc.wait()
    if master:
        vid = os.path.splitext(master)[0] + "_video.mov"
        subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-y", "-i", vid, "-i", edl["audio"], "-map", "0:v", "-map", "1:a",
                        "-c:v", "copy", "-c:a", "pcm_s24le", "-shortest", master], check=True)
        os.remove(vid)
        subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-y", "-i", master, "-c:v", "libx264", "-preset", "slow", "-crf", "16",
                        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", edl["out"]], check=True)
    else:
        subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-y", "-i", tmp, "-i", edl["audio"], "-map", "0:v", "-map", "1:a",
                        "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-shortest", "-movflags", "+faststart", edl["out"]], check=True)
        os.remove(tmp)
    print("ok", edl["out"])


if __name__ == "__main__":
    main(sys.argv[1])
