"""
Extrai camadas com transparência do logotipo VERDADEIRO do Atlas Studio, sem redesenhar nada.

Os PNGs oficiais têm o logo sobre um fundo quase preto (e o horizontal ainda tem um mapa-múndi atrás).
Aqui o fundo é removido por "unmultiply" sobre a cor do fundo: cada pixel c = α·F + (1-α)·b, com b estimado nos
cantos. Assim brilhos e halos viram semitransparência real e compõem limpos sobre qualquer plate escuro.
O mapa e as linhas de grade (muito escuros) caem abaixo do piso de ruído; o restante do mapa sai por máscara
geométrica. Nenhum pixel do desenho é alterado além da separação do fundo.

Saída (pasta informada):
  logo-mark_alpha.png       símbolo (A + órbita + forma de onda)
  logo-atlas_alpha.png      palavra ATLAS
  logo-studio_alpha.png     linha "— STUDIO —"
  logo-subline_alpha.png    "CENTRAL DE PRODUÇÃO MUSICAL"
  logo-lockup_alpha.png     símbolo + ATLAS + STUDIO (sem o subtítulo)
  _preview.png              prova sobre o plate e sobre cinza

Uso: python -I scripts/cinematic/brand/extract_logo.py <repo> <pasta_saida>
"""
import os
import sys
import numpy as np
from PIL import Image


def unmultiply(rgb, bg, floor=0.05, knee=0.16):
    c = rgb.astype(np.float64) / 255.0
    b = np.asarray(bg, dtype=np.float64) / 255.0
    d = np.clip(c - b, 0, None) / np.clip(1 - b, 1e-6, None)
    a_raw = d.max(axis=2)
    k = np.clip((a_raw - floor) / (knee - floor), 0, 1)
    k = k * k * (3 - 2 * k)
    a = a_raw * k
    safe = np.where(a_raw > 1e-6, a_raw, 1)[..., None]
    f = np.clip((c - b * (1 - a_raw[..., None])) / safe, 0, 1)
    out = np.dstack([f, a])
    return (out * 255 + 0.5).astype(np.uint8)


def bg_from_corners(rgb, size=24):
    h, w, _ = rgb.shape
    patches = [rgb[:size, :size], rgb[:size, -size:], rgb[-size:, :size], rgb[-size:, -size:]]
    return np.median(np.concatenate([p.reshape(-1, 3) for p in patches]), axis=0)


def trim(img, pad=8):
    bb = img.getbbox()
    if not bb:
        return img
    x0, y0, x1, y1 = bb
    return img.crop((max(0, x0 - pad), max(0, y0 - pad), min(img.width, x1 + pad), min(img.height, y1 + pad)))


def alpha_threshold_bbox(img, thr=40):
    a = np.asarray(img.getchannel("A"))
    ys, xs = np.where(a > thr)
    return xs.min(), ys.min(), xs.max() + 1, ys.max() + 1


def keep_large_components(img, thr=40, min_area=900, halo=14):
    """Mantém só os componentes conectados grandes (desenho do logo) e o halo em volta; remove luzes soltas."""
    a = np.asarray(img.getchannel("A"))
    solid = a > thr
    h, w = solid.shape
    labels = np.zeros((h, w), dtype=np.int32)
    keep = np.zeros((h, w), dtype=bool)
    current = 0
    for y0 in range(h):
        row = solid[y0]
        for x0 in np.nonzero(row & (labels[y0] == 0))[0]:
            if labels[y0, x0]:
                continue
            current += 1
            stack = [(y0, x0)]
            labels[y0, x0] = current
            pix = []
            while stack:
                y, x = stack.pop()
                pix.append((y, x))
                for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and solid[ny, nx] and not labels[ny, nx]:
                        labels[ny, nx] = current
                        stack.append((ny, nx))
            if len(pix) >= min_area:
                ys, xs = zip(*pix)
                keep[np.array(ys), np.array(xs)] = True
    grown = keep.copy()
    for _ in range(halo):
        g = grown.copy()
        g[1:] |= grown[:-1]
        g[:-1] |= grown[1:]
        g[:, 1:] |= grown[:, :-1]
        g[:, :-1] |= grown[:, 1:]
        grown = g
    arr = np.asarray(img).copy()
    arr[..., 3] = (arr[..., 3] * grown).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def main(repo, out):
    os.makedirs(out, exist_ok=True)
    brand = os.path.join(repo, "src", "renderer", "assets", "brand")

    # Símbolo: logo-mark-square (512) é o recorte oficial do A.
    sq = np.asarray(Image.open(os.path.join(brand, "logo-mark-square.png")).convert("RGB"))
    mark = Image.fromarray(unmultiply(sq, bg_from_corners(sq)), "RGBA")
    mark = mark.crop(alpha_threshold_bbox(mark, 30))
    mark = trim(mark, 12)
    mark.save(os.path.join(out, "logo-mark_alpha.png"), optimize=True)

    # Horizontal (872x512): fundo com mapa. Máscara geométrica remove o mapa (cantos superiores).
    hz = np.asarray(Image.open(os.path.join(brand, "logo-horizontal.png")).convert("RGB")).copy()
    h, w, _ = hz.shape
    bg = np.array([6, 14, 13], dtype=np.float64)
    hz_rgba = unmultiply(hz, bg, floor=0.07, knee=0.2)
    alpha = hz_rgba[..., 3].astype(np.float64)
    yy, xx = np.mgrid[0:h, 0:w]
    sx, sy = w / 872.0, h / 512.0
    keep = np.ones((h, w))
    # mapa à direita (América do Sul) e à esquerda, acima da linha do wordmark
    # (a ponta direita da órbita vai até x≈625; o A começa em y≈35 perto de x≈448)
    keep[(xx > 640 * sx) & (yy < 100 * sy)] = 0
    keep[(xx > 655 * sx) & (yy < 262 * sy)] = 0
    keep[(xx > 735 * sx) & (yy < 340 * sy)] = 0
    keep[(xx < 250 * sx) & (yy < 280 * sy)] = 0
    keep[(yy < 30 * sy) & ((xx < 420 * sx) | (xx > 480 * sx))] = 0
    keep[(xx < 140 * sx)] = 0
    keep[(xx > 760 * sx)] = 0
    hz_rgba[..., 3] = (alpha * keep).astype(np.uint8)
    # Letras pequenas de STUDIO/subtítulo têm componentes de ~60–200 px: o filtro só vale acima do wordmark.
    full = Image.fromarray(hz_rgba, "RGBA")
    top_h = int(268 * sy)
    top = keep_large_components(full.crop((0, 0, w, top_h)), thr=22, min_area=380, halo=16)
    full.paste(top, (0, 0))
    atlas_band = full.crop((0, top_h, w, int(372 * sy)))
    full.paste(keep_large_components(atlas_band, thr=40, min_area=250, halo=10), (0, top_h))

    # Faixas horizontais medidas no arquivo oficial (escala 872x512).
    def band(y0, y1):
        part = full.crop((0, int(y0 * sy), w, int(y1 * sy)))
        return trim(part.crop(alpha_threshold_bbox(part, 50)), 10)

    atlas = band(268, 372)
    studio = band(372, 412)
    subline = band(412, 448)
    atlas.save(os.path.join(out, "logo-atlas_alpha.png"), optimize=True)
    studio.save(os.path.join(out, "logo-studio_alpha.png"), optimize=True)
    subline.save(os.path.join(out, "logo-subline_alpha.png"), optimize=True)

    # Lockup sem subtítulo: símbolo do horizontal (mesma proporção do original) + ATLAS + STUDIO.
    lock = full.crop((0, 0, w, int(412 * sy)))
    lock = trim(lock.crop(alpha_threshold_bbox(lock, 50)), 12)
    lock.save(os.path.join(out, "logo-lockup_alpha.png"), optimize=True)

    # Prova visual
    plate = (3, 8, 9, 255)
    tiles = [mark, lock, atlas, studio, subline]
    W = 40 + sum(t.width for t in tiles[:2]) + 40
    H = 40 + max(t.height for t in tiles[:2]) + 40 + max(t.height for t in tiles[2:]) * 2 + 80
    prev = Image.new("RGBA", (W, H * 2), plate)
    grey = Image.new("RGBA", (W, H), (118, 118, 118, 255))
    prev.paste(grey, (0, H))
    for oy in (0, H):
        x = 20
        for t in tiles[:2]:
            prev.alpha_composite(t, (x, oy + 20))
            x += t.width + 20
        y = oy + 40 + max(t.height for t in tiles[:2])
        x = 20
        for t in tiles[2:]:
            prev.alpha_composite(t, (x, y))
            x += t.width + 20
    prev.convert("RGB").save(os.path.join(out, "_preview.png"))
    for t, n in zip(tiles, ["mark", "lockup", "atlas", "studio", "subline"]):
        print(n, t.size)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
