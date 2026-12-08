"""
Prepara os materiais da abertura "Mergulho": recorta e recolore as filmagens da marca, e escreve o manifesto que o
render lê. Nada é gerado fora daqui: as fontes são os planos já filmados para a identidade (AtlasStudio-Brand).

Uso: python preparar.py <AtlasStudio-Brand> <pasta de saída> <filme.cube> <marca.png> <pasta dos quadros do cartão final>
"""
import glob
import json
import os
import shutil
import subprocess
import sys

BRAND, OUT, CUBE, MARK, CARDS = sys.argv[1:6]
HERE = os.path.dirname(os.path.abspath(__file__))
FF = os.path.join(HERE, "../../../node_modules/ffmpeg-static/ffmpeg.exe")
V = lambda p: os.path.join(BRAND, "veo/r1", p)
K = lambda p: os.path.join(BRAND, "keyframes", p)
V1, V5 = V("1080p/V1_1080p.mp4"), V("1080p/V5_1080p.mp4")
V2, V3, V4, V6 = V("V2/V2-dunas_v1.mp4"), V("V3/V3-fresnel_v1.mp4"), V("V4/V4-revelador_v1.mp4"), V("V6/V6-cinema_v1.mp4")

# Telas do túnel: (fonte, entrada em segundos, quadros)
CLIPS = [
    (V5, 0.3, 30), (V5, 3.2, 30), (V5, 5.4, 30), (V6, 0.0, 24), (V6, 2.2, 24), (V2, 0.5, 20), (V3, 0.2, 24), (V3, 2.6, 20), (V4, 4.8, 20), (V1, 0.6, 30),
    (K("r1/K05-performance/K05-performance_v1.jpg"), 0, 1), (K("r1/K05-performance/K05-performance_v2.jpg"), 0, 1), (K("r1/K05-performance/K05-performance_v4.jpg"), 0, 1),
    (K("r1/K06-cinema/K06-cinema_v1.jpg"), 0, 1), (K("r1/K06-cinema/K06-cinema_v4.jpg"), 0, 1), (K("r1/K02-dunas/K02-dunas_v4.jpg"), 0, 1),
    (K("r1/K01-nota/K01b-cimatica_v3.png"), 0, 1), (K("r1/K03-fresnel/K03-fresnel_v1.png"), 0, 1), (K("r1/K04-revelador/K04-revelador_v1.jpg"), 0, 1),
]
# Telas dentro de telas: fonte, entrada, quadros, instante em que toma o quadro, velocidade, ganho (o clipe congela
# quando acabam os quadros, para a próxima tela ficar presa no lugar),
# e onde a próxima tela nasce dentro dela (centro e meia-largura em -1..1)
LEVELS = [
    (V5, 0.2, 32, 4.2, 1.0, 1.45, (0.195, 0.358, 0.022)),
    (V3, 0.2, 50, 5.4, 1.0, 2.0, (0.49, -0.12, 0.10)),
    (V2, 0.4, 40, 5.9, 1.4, 3.2, (0.0, 0.20, 0.10)),
    (V1, 1.6, 40, 6.4, 1.0, 2.7, (-0.12, 0.05, 0.10)),
    (V4, 4.9, 40, 6.6, 1.0, 1.0, (0.36, 0.05, 0.10)),
    (V6, 2.4, 11, 6.9, 1.0, 2.3, (0.0, 0.02, 0.48)),
    (V5, 3.6, 40, 7.0, 1.0, 1.5, (0.0, 0.0, 0.1)),
]
ZOOM = [[5.5, 0], [6.0, 1], [6.5, 2], [6.75, 3], [7.0, 4], [7.25, 5], [7.5, 6]]
FPS = 60
CARD_FROM = 1.15


def grab(src, start, n, size, prefix, quality):
    vf = f"scale={size[0]}:{size[1]}:force_original_aspect_ratio=increase:flags=lanczos,crop={size[0]}:{size[1]},format=gbrp16le,lut3d=filme.cube:interp=tetrahedral,format=yuvj444p"
    if src.endswith(".mp4"):
        pre = ["-ss", str(start), "-i", src, "-vf", f"fps=24,{vf}"]
    else:
        pre = ["-i", src, "-vf", vf]
    subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-y", *pre, "-frames:v", str(n), "-q:v", quality, f"{prefix}_%03d.jpg"], check=True, cwd=OUT)
    return [os.path.basename(f) for f in sorted(glob.glob(os.path.join(OUT, f"{prefix}_*.jpg")))]


def main():
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(OUT)
    shutil.copy(CUBE, os.path.join(OUT, "filme.cube"))
    from PIL import Image

    mark = Image.open(MARK).convert("RGBA")
    mark.resize((1136, round(1136 * mark.height / mark.width)), Image.Resampling.LANCZOS).save(os.path.join(OUT, "marca.png"))
    clips = [{"files": grab(s, t, n, (512, 288), f"c{i:02d}", "3")} for i, (s, t, n) in enumerate(CLIPS)]
    levels = []
    for i, (s, start, n, t0, speed, gain, (x, y, w)) in enumerate(LEVELS):
        levels.append({"files": grab(s, start, n, (1920, 1080), f"n{i}", "2"), "t0": t0, "speed": speed, "gain": gain, "next": {"x": x, "y": y, "w": w}})
    cards = []
    for f in sorted(glob.glob(os.path.join(CARDS, "f_*.png"))):
        shutil.copy(f, os.path.join(OUT, "cartao_" + os.path.basename(f)))
        cards.append("cartao_" + os.path.basename(f))
    # mesma geometria de endCardLayout(1920, 1080)
    W, H = 1920, 1080
    lh = H * 0.4
    s = lh / 369
    lw, tag = 568 * s, H * 0.042
    top = H / 2 - (lh + tag * 1.35 + tag) / 2 - H * 0.02
    push = 1 + 0.06 * (1 - CARD_FROM / 4.5) ** 3
    json.dump({"clipW": 512, "clipH": 288, "clips": clips, "levels": levels, "zoomKeys": ZOOM, "cards": cards, "push": push,
               "layout": {"x": (W - lw) / 2 / W, "y": top / H, "w": lw / W, "h": lh / H}}, open(os.path.join(OUT, "manifesto.json"), "w"))
    print(sum(len(c["files"]) for c in clips), "quadros de túnel,", sum(len(l["files"]) for l in levels), "de mergulho,", len(cards), "de cartão")


if __name__ == "__main__":
    main()
