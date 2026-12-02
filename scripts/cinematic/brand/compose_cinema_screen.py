"""
Continuidade S5 → S6: insere o quadro real da performance (S5) na tela do cinema (S6), com aparência de projeção.

Saídas:
  K06c-cinema_composto.png     teatro inteiro com a cantora do S5 na tela (quadro final do Veo no S6)
  K06c-cinema_close.png        close 16:9 na tela (quadro inicial do Veo no S6: o recuo parte daqui)

Uso: python -I compose_cinema_screen.py <k06.jpg> <k05.jpg> <pasta_saida> x0 y0 x1 y1
"""
import os
import sys
import numpy as np
from PIL import Image, ImageFilter, ImageEnhance


def cover(img, w, h, cy=0.42):
    s = max(w / img.width, h / img.height)
    im = img.resize((round(img.width * s), round(img.height * s)), Image.Resampling.LANCZOS)
    x0 = (im.width - w) // 2
    y0 = int((im.height - h) * cy)
    return im.crop((x0, y0, x0 + w, y0 + h))


def main(k06, k05, out, x0, y0, x1, y1):
    x0, y0, x1, y1 = map(int, (x0, y0, x1, y1))
    base = Image.open(k06).convert("RGB")
    perf = Image.open(k05).convert("RGB")
    w, h = x1 - x0, y1 - y0
    shot = cover(perf, w, h)
    # aparência de projeção: um pouco mais suave, pretos levemente levantados, brilho de lâmpada no centro
    shot = shot.filter(ImageFilter.GaussianBlur(0.8))
    shot = ImageEnhance.Contrast(shot).enhance(0.92)
    arr = np.asarray(shot).astype(np.float32) / 255.0
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    hot = 1.0 + 0.10 * np.exp(-(((xx - w / 2) / (w * 0.45)) ** 2 + ((yy - h / 2) / (h * 0.5)) ** 2))
    arr = np.clip(0.025 + arr * 0.975 * hot[..., None], 0, 1)
    # borda suave de 4 px para casar com a moldura da tela original
    mask = Image.new("L", (w, h), 255).filter(ImageFilter.GaussianBlur(0))
    m = np.ones((h, w), np.float32)
    f = 4
    ramp = np.clip(np.minimum.reduce([xx, w - 1 - xx, yy, h - 1 - yy]) / f, 0, 1)
    m *= ramp
    comp = np.asarray(base).astype(np.float32) / 255.0
    region = comp[y0:y1, x0:x1]
    comp[y0:y1, x0:x1] = region * (1 - m[..., None]) + arr * m[..., None]
    # luz da tela derramando suavemente sobre o palco e a moldura (mantém o que já havia)
    glow = Image.fromarray((arr * 255).astype(np.uint8)).resize((max(1, w // 8), max(1, h // 8))).resize((w, h))
    spill = np.zeros_like(comp)
    pad = int(h * 0.35)
    gx0, gy0, gx1, gy1 = max(0, x0 - pad), max(0, y0 - pad), min(comp.shape[1], x1 + pad), min(comp.shape[0], y1 + pad)
    big = Image.fromarray((arr * 255).astype(np.uint8)).resize((gx1 - gx0, gy1 - gy0)).filter(ImageFilter.GaussianBlur(pad / 3))
    spill[gy0:gy1, gx0:gx1] = np.asarray(big).astype(np.float32) / 255.0
    outside = np.ones(comp.shape[:2], np.float32)
    outside[y0:y1, x0:x1] = 1 - m
    comp = np.clip(comp + spill * 0.10 * outside[..., None], 0, 1)
    full = Image.fromarray((comp * 255 + 0.5).astype(np.uint8))
    os.makedirs(out, exist_ok=True)
    full.save(os.path.join(out, "K06c-cinema_composto.png"))
    # close 16:9 com a tela quase preenchendo o quadro
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    cw = (x1 - x0) * 1.12
    ch = cw * 9 / 16
    box = (int(cx - cw / 2), int(cy - ch / 2), int(cx + cw / 2), int(cy + ch / 2))
    close = full.crop(box).resize((1920, 1080), Image.Resampling.LANCZOS)
    close.save(os.path.join(out, "K06c-cinema_close.png"))
    print("ok", full.size, box)


if __name__ == "__main__":
    main(*sys.argv[1:8])
