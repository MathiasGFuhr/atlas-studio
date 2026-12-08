"""
Leva a marca e a abertura para a cor do sistema (Luz ambiente, vermelhão #ff5a36).

Uma correção de cor em OKLCH, sem redesenhar nada: luz, textura, recorte e tempos ficam iguais.
  marca  esmeralda vira brasa, ouro vira vermelhão e os brilhos ficam claros (logo, ícone, cartão final)
  filme  esmeralda e ouro viram vermelhão, sombras frias viram preto quente e a pele fica como foi filmada
         (serve também para as fotos verdes das boas-vindas)
  fundo  o horizonte do cartão final e da Sala de Estreia, todo em preto quente e vermelhão

Uso (a fonte é sempre a arte original; rodar sobre um arquivo já recolorido estraga a cor):
  python recolor_luz_ambiente.py cube <marca|filme|fundo> saida.cube
  python recolor_luz_ambiente.py img  <marca|filme|fundo> entrada saida
"""
import sys
import numpy as np
from PIL import Image

M1 = np.array([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]])
M2 = np.array([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099], [0.0259040371, 0.7827717662, -0.8086757660]])
M1I, M2I = np.linalg.inv(M1), np.linalg.inv(M2)


def to_lab(rgb):
    lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    return np.cbrt(lin @ M1.T) @ M2.T


def to_lin(lab):
    return ((lab @ M2I.T) ** 3) @ M1I.T


def to_rgb(lab):
    """Volta para sRGB reduzindo a croma até caber, para a cor não virar outro matiz no corte."""
    lo, hi = np.zeros(lab.shape[:-1]), np.ones(lab.shape[:-1])
    ok = ((to_lin(lab) >= -1e-4) & (to_lin(lab) <= 1.0001)).all(-1)
    for _ in range(12):
        mid = (lo + hi) / 2
        t = lab.copy()
        t[..., 1:] *= mid[..., None]
        lin = to_lin(t)
        inside = ((lin >= -1e-4) & (lin <= 1.0001)).all(-1)
        lo, hi = np.where(inside, mid, lo), np.where(inside, hi, mid)
    out = lab.copy()
    out[..., 1:] *= np.where(ok, 1.0, lo)[..., None]
    lin = np.clip(to_lin(out), 0, 1)
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)


def smooth(x, a, b):
    k = np.clip((x - a) / (b - a), 0, 1)
    return k * k * (3 - 2 * k)


def grade(rgb, mode):
    lab = to_lab(rgb)
    L, C = lab[..., 0], np.hypot(lab[..., 1], lab[..., 2])
    h = np.degrees(np.arctan2(lab[..., 2], lab[..., 1])) % 360
    cold = smooth(h, 108, 140) * (1 - smooth(h, 300, 345))  # esmeralda, petróleo e azul
    if mode == "marca":
        # metal em vermelhão: a croma vem da luz (brasa no escuro, #ff5a36 no meio, quase branco no brilho)
        metal = smooth(C, 0.012, 0.055)
        light = L * (1 - cold * metal * 0.10) + (1 - cold) * metal * 0.035 * smooth(L, 0.3, 0.6)
        ramp = np.interp(light, [0.0, 0.18, 0.30, 0.50, 0.68, 0.80, 0.90, 1.0], [0.0, 0.025, 0.09, 0.175, 0.215, 0.135, 0.05, 0.0])
        chroma = ramp * metal + C * 0.5 * (1 - metal)
        hue = np.interp(light, [0.2, 0.68, 0.85, 1.0], [32, 35, 42, 55])
    elif mode == "fundo":
        # só luz e vermelhão: o brilho do horizonte vira brasa contínua, sem faixa cinza na passagem
        light = L * np.interp(L, [0.0, 0.18, 0.28, 0.45, 1.0], [0.9, 0.86, 0.86, 0.95, 0.97])
        chroma = np.interp(light, [0.0, 0.14, 0.24, 0.40, 0.65, 0.80, 1.0], [0.0, 0.005, 0.034, 0.12, 0.205, 0.14, 0.0])
        hue = np.interp(L, [0.2, 0.7, 1.0], [31, 37, 50])
        cold = np.zeros_like(L)
    else:
        # até 52° é pele: fica. Daí até o amarelo, o matiz encosta no vermelhão.
        hue = np.interp(h, [0, 46, 58, 75, 110, 360], [8, 46, 47, 38, 36, 8])
        warm = smooth(h, 56, 76) * (1 - smooth(h, 115, 140))
        chroma = C * (1 + 0.75 * warm * smooth(C, 0.03, 0.10))
        light = L + 0.07 * cold * smooth(C, 0.06, 0.12) * smooth(L, 0.2, 0.4)
        hue = hue * (1 - cold) + 33 * cold
        chroma = chroma * (1 - cold) + C * np.interp(C, [0, 0.02, 0.06, 0.12], [0.3, 0.55, 1.3, 1.8]) * cold
    # o fundo antigo da janela (#0D1218) encontra o novo (#0f0d0d)
    light = light * (1 - 0.08 * cold * (1 - smooth(L, 0.16, 0.4)))
    a = np.radians(hue)
    return to_rgb(np.stack([light, chroma * np.cos(a), chroma * np.sin(a)], -1))


def main():
    kind, mode = sys.argv[1], sys.argv[2]
    if kind == "cube":
        n = 65
        ax = np.linspace(0, 1, n)
        b, g, r = np.meshgrid(ax, ax, ax, indexing="ij")
        out = grade(np.stack([r, g, b], -1).reshape(-1, 3), mode)
        with open(sys.argv[3], "w", encoding="ascii", newline="\n") as f:
            f.write(f"LUT_3D_SIZE {n}\n")
            np.savetxt(f, out, fmt="%.6f")
        return
    src = Image.open(sys.argv[3])
    im = np.asarray(src.convert("RGBA")).astype(np.float64) / 255
    # recorte com brilho translúcido: a cor certa é a que se vê sobre o preto, não a do arquivo
    alpha = im[..., 3:]
    seen = grade(im[..., :3] * alpha, mode)
    alpha = np.where(alpha > 0, np.maximum(alpha, seen.max(-1, keepdims=True)), 0)
    rgb = seen / np.maximum(alpha, 1e-4)
    rng = np.random.default_rng(7)
    rgb = np.clip(rgb * 255 + rng.uniform(-0.5, 0.5, rgb.shape[:2] + (1,)), 0, 255)
    out = Image.fromarray(np.dstack([rgb, alpha * 255]).round().astype(np.uint8), "RGBA")
    dst = sys.argv[4]
    if dst.endswith(".jpg"):
        out.convert("RGB").save(dst, quality=92, subsampling=0, optimize=True, progressive=True)
    elif dst.endswith(".webp"):
        out.save(dst, quality=94, method=6, exact=True)
    else:
        out.save(dst, optimize=True)


if __name__ == "__main__":
    main()
