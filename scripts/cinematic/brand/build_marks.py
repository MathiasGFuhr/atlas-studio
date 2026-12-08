"""
Monta o ícone do app e os logotipos da interface a partir da marca limpa (atlas-lockup.webp, fundo transparente).

Ícone: noite quente com a luz vermelhão subindo de baixo, como no último quadro da abertura. Até 48 px a marca
fotográfica vira borrão, então entra um desenho simplificado do mesmo "A" com a órbita.

Uso (na raiz do repositório): python scripts/cinematic/brand/build_marks.py
"""
import io
import struct

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

BRAND = "src/renderer/assets/brand/"
LOCKUP = Image.open("src/renderer/assets/intro/atlas-lockup.webp").convert("RGBA")
MARK = LOCKUP.crop((180, 0, 1000, 474))
L = Image.Resampling.LANCZOS


def night(n, small):
    """Fundo: preto quente, clarão vindo de baixo e um halo fraco atrás da marca."""
    y, x = np.mgrid[0:n, 0:n] / (n - 1)
    floor = np.exp(-(((x - 0.5) / 0.42) ** 2 + ((y - 1.08) / (0.36 if small else 0.32)) ** 2))
    halo = np.exp(-(((x - 0.5) / 0.38) ** 2 + ((y - 0.46) / 0.34) ** 2)) * 0.16
    base = np.array([15, 10, 9.0]) * (1.25 - 0.5 * y)[..., None]
    rgb = base + floor[..., None] * np.array([250, 78, 38.0]) * 0.9 + halo[..., None] * np.array([230, 66, 30.0])
    return Image.fromarray(np.clip(rgb, 0, 255).astype("uint8")).convert("RGBA")


def simple_mark(n):
    """O "A" com a órbita em formas cheias, para tamanhos pequenos."""
    s = n / 1000
    p = lambda pts: [((x * 1.22 - 222) * s, (y * 1.42 + 140) * s) for x, y in pts]
    a = Image.new("L", (n, n), 0)
    d = ImageDraw.Draw(a)
    d.polygon(p([(590, 0), (262, 474), (398, 474), (590, 178)]), fill=255)
    d.polygon(p([(590, 0), (908, 474), (762, 474), (560, 150)]), fill=255)
    t = np.linspace(0, 1, 160)[:, None]
    c = [np.array(q, float) for q in p([(236, 372), (330, 470), (760, 400), (930, 170)])]
    curve = (1 - t) ** 3 * c[0] + 3 * (1 - t) ** 2 * t * c[1] + 3 * (1 - t) * t**2 * c[2] + t**3 * c[3]
    gap, ring = Image.new("L", (n, n), 0), Image.new("L", (n, n), 0)
    for (x, y), k in zip(curve, t[:, 0]):
        r = (14 + 30 * k) * s
        ImageDraw.Draw(gap).ellipse((x - r - 34 * s, y - r - 34 * s, x + r + 34 * s, y + r + 34 * s), fill=255)
        ImageDraw.Draw(ring).ellipse((x - r, y - r, x + r, y + r), fill=255)
    yy = np.linspace(0, 1, n)[:, None, None]
    grad = np.array([255, 196, 172.0]) * np.clip(1 - yy * 1.9, 0, 1) + np.array([255, 90, 54.0]) * np.clip(yy * 1.9, 0, 1)
    out = Image.fromarray(np.broadcast_to(grad, (n, n, 3)).astype("uint8")).convert("RGBA")
    out.putalpha(ImageChops.subtract(a, gap))
    out.paste(Image.new("RGBA", (n, n), (255, 240, 233, 255)), (0, 0), ring)
    return out


def tile(size, rounded=True):
    small = size <= 48
    n = size * 16 if small else max(1024, size * 2)
    im = night(n, small)
    if small:
        im.alpha_composite(simple_mark(n))
    else:
        w = round(n * 0.98)
        m = MARK.resize((w, round(w * MARK.height / MARK.width)), L)
        pos = ((n - w) // 2 - round(n * 0.005), round(n * 0.2))
        glow = Image.new("RGBA", im.size, (0, 0, 0, 0))
        glow.paste(m, pos)
        glow = glow.filter(ImageFilter.GaussianBlur(n * 0.03))
        im = Image.fromarray(np.clip(np.asarray(im)[..., :3] + np.asarray(glow, float)[..., :3] * np.asarray(glow, float)[..., 3:] / 255 * 0.5, 0, 255).astype("uint8")).convert("RGBA")
        im.alpha_composite(m, (max(0, pos[0]), pos[1]))
    if rounded:
        mask = Image.new("L", (n, n), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, n - 1, n - 1), n * 0.22, fill=255)
        edge = Image.new("RGBA", (n, n), (0, 0, 0, 0))
        ImageDraw.Draw(edge).rounded_rectangle((0, 0, n - 1, n - 1), n * 0.22, outline=(255, 150, 120, 70), width=max(2, round(n * (0.03 if small else 0.008))))
        im.alpha_composite(edge)
        im.putalpha(mask)
    return im.resize((size, size), L)


def horizontal(w, h):
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    lh = round(h * 0.92)
    lw = round(lh * LOCKUP.width / LOCKUP.height)
    out.alpha_composite(LOCKUP.resize((lw, lh), L), ((w - lw) // 2, (h - lh) // 2))
    return out


def save_ico(path, sizes):
    blobs = []
    for s in sizes:
        b = io.BytesIO()
        tile(s).save(b, "PNG")
        blobs.append(b.getvalue())
    off = 6 + 16 * len(sizes)
    with open(path, "wb") as f:
        f.write(struct.pack("<HHH", 0, 1, len(sizes)))
        for s, b in zip(sizes, blobs):
            f.write(struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(b), off))
            off += len(b)
        for b in blobs:
            f.write(b)


if __name__ == "__main__":
    tile(512).save("build/icon.png", optimize=True)
    save_ico("build/icon.ico", [16, 24, 32, 48, 64, 128, 256])
    for name, size in (("logo-mark-square", 512), ("logo-mark", 256), ("logo-mark.optimized", 128), ("logo-ai", 256), ("logo-ai.optimized", 128)):
        tile(size, rounded=False).save(f"{BRAND}{name}.png", optimize=True)
    for path, size in ((BRAND + "logo-horizontal.png", (872, 512)), (BRAND + "logo-kit.png", (872, 512)), (BRAND + "logo-horizontal.optimized.png", (654, 384)),
                       ("src/splash/logo.png", (872, 512)), ("src/splash/logo.optimized.png", (654, 384))):
        horizontal(*size).save(path, optimize=True)
