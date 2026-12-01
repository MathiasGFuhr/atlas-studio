"""Conversão única do StableSyncNet (LatentSync 1.6, ByteDance) para dois modelos ONNX (visual e áudio).

Licenças: arquitetura reimplementada a partir de latentsync/models/stable_syncnet.py e attention.py (Apache-2.0,
Copyright 2024 Bytedance Ltd.); pesos `stable_syncnet.pt` sob openrail++ (huggingface.co/ByteDance/LatentSync-1.6).

Roda SOMENTE no ambiente descartável de conversão (torch CPU + onnx). O Atlas usa apenas onnxruntime.
Os pesos são carregados em modo estrito: qualquer diferença de arquitetura aborta a conversão.

Uso:
  python -I convert_stable_syncnet.py <stable_syncnet.pt> <pasta_saida>
"""

import hashlib
import json
import sys
from pathlib import Path

import torch
import torch.nn.functional as F
from torch import nn

AUDIO_CFG = dict(
    in_channels=1,
    block_out_channels=[32, 64, 128, 256, 512, 1024, 2048],
    downsample_factors=[[2, 1], 2, 2, 1, 2, 2, [2, 3]],
    attn_blocks=[0, 0, 0, 1, 1, 0, 0],
)
VISUAL_CFG = dict(
    in_channels=48,
    block_out_channels=[64, 128, 256, 256, 512, 1024, 2048, 2048],
    downsample_factors=[[1, 2], 2, 2, 2, 2, 2, 2, 2],
    attn_blocks=[0, 0, 0, 0, 1, 1, 0, 0],
)
AUDIO_SHAPE = (1, 80, 52)
VISUAL_SHAPE = (48, 128, 256)


class ResnetBlock2D(nn.Module):
    def __init__(self, in_channels, out_channels, downsample_factor):
        super().__init__()
        self.norm1 = nn.GroupNorm(32, in_channels, eps=1e-6, affine=True)
        self.conv1 = nn.Conv2d(in_channels, out_channels, 3, 1, 1)
        self.norm2 = nn.GroupNorm(32, out_channels, eps=1e-6, affine=True)
        self.conv2 = nn.Conv2d(out_channels, out_channels, 3, 1, 1)
        self.act = nn.SiLU()
        self.conv_shortcut = nn.Conv2d(in_channels, out_channels, 1, 1, 0) if in_channels != out_channels else None
        if isinstance(downsample_factor, list):
            downsample_factor = tuple(downsample_factor)
        if downsample_factor == 1:
            self.downsample_conv = None
        else:
            self.downsample_conv = nn.Conv2d(out_channels, out_channels, 3, downsample_factor, 0)
            self.pad = (0, 1, 0, 1)
            if isinstance(downsample_factor, tuple):
                if downsample_factor[0] == 1:
                    self.pad = (0, 1, 1, 1)
                elif downsample_factor[1] == 1:
                    self.pad = (1, 1, 0, 1)

    def forward(self, x):
        h = self.conv1(self.act(self.norm1(x)))
        h = self.conv2(self.act(self.norm2(h)))
        if self.conv_shortcut is not None:
            x = self.conv_shortcut(x)
        h = h + x
        if self.downsample_conv is not None:
            h = self.downsample_conv(F.pad(h, self.pad, mode="constant", value=0))
        return h


class Attention(nn.Module):
    def __init__(self, dim, heads=8):
        super().__init__()
        self.heads = heads
        self.to_q = nn.Linear(dim, dim, bias=True)
        self.to_k = nn.Linear(dim, dim, bias=True)
        self.to_v = nn.Linear(dim, dim, bias=True)
        self.to_out = nn.ModuleList([nn.Linear(dim, dim), nn.Dropout(0.0)])

    def _split(self, t):
        b, n, d = t.shape
        return t.reshape(b, n, self.heads, d // self.heads).permute(0, 2, 1, 3)

    def forward(self, x):
        q, k, v = self._split(self.to_q(x)), self._split(self.to_k(x)), self._split(self.to_v(x))
        h = F.scaled_dot_product_attention(q, k, v)
        b, heads, n, hd = h.shape
        return self.to_out[0](h.permute(0, 2, 1, 3).reshape(b, n, heads * hd))


class GEGLU(nn.Module):
    def __init__(self, dim_in, dim_out):
        super().__init__()
        self.proj = nn.Linear(dim_in, dim_out * 2)

    def forward(self, x):
        hidden, gate = self.proj(x).chunk(2, dim=-1)
        return hidden * F.gelu(gate)


class FeedForward(nn.Module):
    def __init__(self, dim):
        super().__init__()
        inner = dim * 4
        self.net = nn.ModuleList([GEGLU(dim, inner), nn.Dropout(0.0), nn.Linear(inner, dim)])

    def forward(self, x):
        for m in self.net:
            x = m(x)
        return x


class AttentionBlock2D(nn.Module):
    def __init__(self, dim):
        super().__init__()
        self.norm1 = nn.GroupNorm(32, dim, eps=1e-6, affine=True)
        self.norm2 = nn.LayerNorm(dim)
        self.norm3 = nn.LayerNorm(dim)
        self.ff = FeedForward(dim)
        self.conv_in = nn.Conv2d(dim, dim, 1, 1, 0)
        self.conv_out = nn.Conv2d(dim, dim, 1, 1, 0)
        self.attn = Attention(dim, heads=8)

    def forward(self, x):
        b, c, h, w = x.shape
        residual = x
        y = self.conv_in(self.norm1(x))
        y = y.flatten(2).transpose(1, 2)  # b (h w) c
        y = self.attn(self.norm2(y)) + y
        y = self.ff(self.norm3(y)) + y
        y = y.transpose(1, 2).reshape(b, c, h, w)
        return self.conv_out(y) + residual


class DownEncoder2D(nn.Module):
    def __init__(self, in_channels, block_out_channels, downsample_factors, attn_blocks):
        super().__init__()
        self.conv_in = nn.Conv2d(in_channels, block_out_channels[0], 3, 1, 1)
        self.down_blocks = nn.ModuleList([])
        out_ch = block_out_channels[0]
        for i, ch in enumerate(block_out_channels):
            in_ch, out_ch = out_ch, ch
            self.down_blocks.append(ResnetBlock2D(in_ch, out_ch, downsample_factors[i]))
            if attn_blocks[i] == 1:
                self.down_blocks.append(AttentionBlock2D(out_ch))
        self.norm_out = nn.GroupNorm(32, block_out_channels[-1], eps=1e-6)
        self.act_out = nn.ReLU()

    def forward(self, x):
        x = self.conv_in(x)
        for blk in self.down_blocks:
            x = blk(x)
        return self.act_out(self.norm_out(x))


class NormalizedEncoder(nn.Module):
    """Encoder + achatamento + normalização L2 (idêntico ao forward do StableSyncNet)."""

    def __init__(self, enc):
        super().__init__()
        self.enc = enc

    def forward(self, x):
        e = self.enc(x)
        return F.normalize(e.reshape(e.shape[0], -1), p=2, dim=1)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main(ckpt_path: str, out_dir: str) -> None:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    sd = torch.load(ckpt_path, map_location="cpu", weights_only=True)["state_dict"]

    audio = DownEncoder2D(**AUDIO_CFG)
    visual = DownEncoder2D(**VISUAL_CFG)
    # Nomes do checkpoint original: act_fn_out (sem parâmetros) — só pesos com parâmetros são comparados.
    a_sd = {k[len("audio_encoder."):]: v for k, v in sd.items() if k.startswith("audio_encoder.")}
    v_sd = {k[len("visual_encoder."):]: v for k, v in sd.items() if k.startswith("visual_encoder.")}
    audio.load_state_dict(a_sd, strict=True)
    visual.load_state_dict(v_sd, strict=True)
    assert len(a_sd) + len(v_sd) == len(sd), "chaves inesperadas no checkpoint"

    manifest = {"source": Path(ckpt_path).name, "sourceSha256": sha256(Path(ckpt_path)), "models": {}}
    torch.manual_seed(0)
    for name, enc, shape in (("audio", audio, AUDIO_SHAPE), ("visual", visual, VISUAL_SHAPE)):
        model = NormalizedEncoder(enc).eval()
        dummy = torch.randn(2, *shape)
        target = out / f"stable_syncnet_{name}.onnx"
        with torch.no_grad():
            reference = model(dummy).numpy()
            torch.onnx.export(
                model,
                (dummy,),
                str(target),
                input_names=["input"],
                output_names=["embedding"],
                dynamic_axes={"input": {0: "batch"}, "embedding": {0: "batch"}},
                opset_version=17,
                dynamo=False,
                external_data=False,
            )
        import onnxruntime as ort  # noqa: PLC0415 — opcional: valida equivalência numérica se disponível

        sess = ort.InferenceSession(str(target), providers=["CPUExecutionProvider"])
        got = sess.run(None, {"input": dummy.numpy()})[0]
        max_err = float(abs(got - reference).max())
        assert max_err < 1e-3, f"{name}: divergência ONNX x torch {max_err}"
        manifest["models"][name] = {
            "file": target.name,
            "sha256": sha256(target),
            "inputShape": list(shape),
            "embeddingDim": int(got.shape[1]),
            "maxAbsErrorVsTorch": max_err,
        }
        print(name, "ok", target.stat().st_size, max_err, flush=True)

    (out / "stable_syncnet_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
