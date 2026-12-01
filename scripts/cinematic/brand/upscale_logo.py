"""
Ampliação FIEL das camadas do logotipo verdadeiro (sem IA, sem redesenho).

Não existe arquivo original do logo atual acima de 872 px (busca em C:\\Projetos, D:\\ e pastas do usuário em
01/12/2026). Esta ampliação é determinística: reamostragem Lanczos em luz linear (cores premultiplicadas pelo
alfa, para não criar halos escuros), alfa ampliado à parte, e nitidez leve só na luminância. Geometria, cores e
proporções são exatamente as do arquivo oficial; nenhum detalhe novo é inventado.

Uso: python -I upscale_logo.py <pasta_logo> <fator>
Gera <nome>_x<fator>.png ao lado de cada camada e _upscale_compare.png.
"""
import os
import sys
import numpy as np
from PIL import Image, ImageFilter


def srgb_to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def resize_channel(arr, size):
    im = Image.fromarray(arr.astype(np.float32), mode="F")
    return np.asarray(im.resize(size, Image.Resampling.LANCZOS))


def upscale(img, factor):
    rgba = np.asarray(img.convert("RGBA")).astype(np.float32) / 255.0
    a = rgba[..., 3]
    lin = srgb_to_linear(rgba[..., :3]) * a[..., None]  # premultiplicado em luz linear
    size = (img.width * factor, img.height * factor)
    out_a = np.clip(resize_channel(a, size), 0, 1)
    out_lin = np.stack([resize_channel(lin[..., c], size) for c in range(3)], axis=2)
    safe = np.where(out_a > 1e-4, out_a, 1)[..., None]
    rgb = linear_to_srgb(np.clip(out_lin / safe, 0, 1))
    res = Image.fromarray((np.dstack([rgb, out_a]) * 255 + 0.5).astype(np.uint8), "RGBA")
    # nitidez leve apenas na luminância (mantém cor e alfa intactos)
    ycc = res.convert("RGB").convert("YCbCr")
    y, cb, cr = ycc.split()
    y = y.filter(ImageFilter.UnsharpMask(radius=1.6 * factor / 4, percent=55, threshold=2))
    sharp = Image.merge("YCbCr", (y, cb, cr)).convert("RGB")
    sharp.putalpha(res.getchannel("A"))
    return sharp


def main(folder, factor):
    factor = int(factor)
    outs = []
    for name in ("logo-lockup_alpha", "logo-mark_alpha", "logo-atlas_alpha", "logo-studio_alpha", "logo-subline_alpha"):
        src = os.path.join(folder, f"{name}.png")
        if not os.path.exists(src):
            continue
        up = upscale(Image.open(src), factor)
        dst = os.path.join(folder, f"{name}_x{factor}.png")
        up.save(dst, optimize=True)
        outs.append((name, up.size))
        if name == "logo-lockup_alpha":
            orig = Image.open(src).convert("RGBA")
            box = (230, 110, 370, 200)  # forma de onda e vértice da órbita
            crop_o = orig.crop(box).resize(((box[2] - box[0]) * factor, (box[3] - box[1]) * factor), Image.Resampling.BICUBIC)
            crop_u = up.crop(tuple(v * factor for v in box))
            cmp_img = Image.new("RGBA", (crop_o.width * 2 + 20, crop_o.height), (3, 8, 9, 255))
            cmp_img.alpha_composite(crop_o, (0, 0))
            cmp_img.alpha_composite(crop_u, (crop_o.width + 20, 0))
            cmp_img.convert("RGB").save(os.path.join(folder, "_upscale_compare.png"))
    for n, s in outs:
        print(n, s)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 4)
