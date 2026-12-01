"""Atlas LipSync QC — worker de medição audiovisual (somente medição; a classificação fica no Atlas/TypeScript).

Entrada: JSON de requisição (ver `REQUEST_FIELDS`). Saída: JSON com séries por quadro, janelas e metadados.
Nada aqui decide aprovação: o worker mede e relata; os limiares calibrados vivem em
`src/shared/aiStudio/lipSyncQc.ts`, versionados.

Sinais medidos:
  A) articulação — MediaPipe Face Landmarker (Apache-2.0): abertura interna dos lábios normalizada pela distância
     interocular, blendshape `jawOpen`, presença do rosto; atividade vocal pela voz isolada (DSP estéreo de canal
     central ou faixa vocal fornecida).
  B) correspondência audiovisual — StableSyncNet (LatentSync 1.6, openrail++) em ONNX: similaridade de cosseno entre
     16 quadros (metade inferior do rosto alinhado, 256 px) e 52 quadros de mel, com varredura de deslocamento.

Convenções de tempo: tudo em segundos do VÍDEO, reamostrado para 25 fps (exigência do modelo).
Offset `d` em quadros: a janela visual em `s` casa melhor com o áudio em `s + d`.
  d > 0 → a boca mostra agora o que só soa depois (boca ADIANTADA); d < 0 → boca ATRASADA.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

WORKER_VERSION = "atlas-lipsync-qc-worker/1.1.0"
FPS = 25
SR = 16000
SYNC_FRAMES = 16
MEL_PER_SEC = 80  # hop 200 @ 16 kHz
MEL_WINDOW = math.ceil(SYNC_FRAMES / 5 * 16)  # 52, igual ao SyncNetDataset do LatentSync

REQUEST_FIELDS = {
    "videoPath": "MP4 gerado",
    "referenceAudioPath": "áudio derivado do master para a cena (WAV de geração)",
    "referenceAudioOffsetSec": "instante do vídeo em que o áudio de referência começa (padrão 0)",
    "vocalStemPath": "opcional: faixa vocal isolada na mesma linha do tempo do áudio de referência",
    "analysisStartSec / analysisEndSec": "opcional: recorte em segundos do vídeo",
    "ffmpegPath": "binário do FFmpeg",
    "modelsDir": "pasta com face_landmarker.task e stable_syncnet_{audio,visual}.onnx",
    "maxOffsetFrames": "varredura ± quadros (padrão 30; a decisão usa ±15, o resto é diagnóstico)",
    "windowStrideFrames": "passo entre janelas visuais (padrão 4)",
    "threads": "threads do onnxruntime (padrão 3)",
    "evidenceDir": "opcional: pasta para recortes de evidência",
    "audioOverrideSource": "opcional: 'mix' força o uso da mixagem em vez da voz isolada no SyncNet",
}


# ----------------------------------------------------------------------------------------------- util

def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def run_ffmpeg_bytes(ffmpeg: str, args: list[str]) -> bytes:
    proc = subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", *args], capture_output=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg falhou ({proc.returncode}): {proc.stderr.decode('utf-8', 'replace')[-400:]}")
    return proc.stdout


def decode_audio(ffmpeg: str, path: str, channels: int) -> np.ndarray:
    raw = run_ffmpeg_bytes(ffmpeg, ["-i", path, "-vn", "-ac", str(channels), "-ar", str(SR), "-f", "f32le", "pipe:1"])
    data = np.frombuffer(raw, dtype=np.float32)
    return data.reshape(-1, channels) if channels > 1 else data.copy()


def probe_video(ffmpeg: str, path: str) -> dict:
    proc = subprocess.run([ffmpeg, "-hide_banner", "-i", path], capture_output=True, check=False)
    text = proc.stderr.decode("utf-8", "replace")
    info: dict = {"durationSec": None, "width": None, "height": None, "fps": None}
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("Duration:"):
            hms = line.split(",")[0].split("Duration:")[1].strip()
            if hms != "N/A":
                h, m, s = hms.split(":")
                info["durationSec"] = int(h) * 3600 + int(m) * 60 + float(s)
        if "Video:" in line and info["width"] is None:
            for part in line.split(","):
                part = part.strip()
                tok = part.split(" ")[0]
                if "x" in tok and tok.replace("x", "").isdigit():
                    w, h = tok.split("x")
                    info["width"], info["height"] = int(w), int(h)
                if part.endswith(" fps"):
                    try:
                        info["fps"] = float(part.split(" ")[0])
                    except ValueError:
                        pass
    return info


# ----------------------------------------------------------------------------------------------- áudio

def _hz_to_mel(f):
    f = np.asanyarray(f, dtype=np.float64)
    f_sp = 200.0 / 3
    mels = f / f_sp
    min_log_hz, min_log_mel, logstep = 1000.0, 1000.0 / f_sp, math.log(6.4) / 27.0
    return np.where(f >= min_log_hz, min_log_mel + np.log(np.maximum(f, 1e-12) / min_log_hz) / logstep, mels)


def _mel_to_hz(m):
    m = np.asanyarray(m, dtype=np.float64)
    f_sp = 200.0 / 3
    freqs = f_sp * m
    min_log_hz, min_log_mel, logstep = 1000.0, 1000.0 / f_sp, math.log(6.4) / 27.0
    return np.where(m >= min_log_mel, min_log_hz * np.exp(logstep * (m - min_log_mel)), freqs)


def mel_basis(sr=SR, n_fft=800, n_mels=80, fmin=55.0, fmax=7600.0) -> np.ndarray:
    """Equivalente a librosa.filters.mel(htk=False, norm='slaney')."""
    fftfreqs = np.linspace(0, sr / 2, 1 + n_fft // 2)
    mel_f = _mel_to_hz(np.linspace(_hz_to_mel(fmin), _hz_to_mel(fmax), n_mels + 2))
    fdiff = np.diff(mel_f)
    ramps = mel_f[:, None] - fftfreqs[None, :]
    weights = np.zeros((n_mels, len(fftfreqs)))
    for i in range(n_mels):
        lower = -ramps[i] / fdiff[i]
        upper = ramps[i + 2] / fdiff[i + 1]
        weights[i] = np.maximum(0, np.minimum(lower, upper))
    enorm = 2.0 / (mel_f[2 : n_mels + 2] - mel_f[:n_mels])
    return (weights * enorm[:, None]).astype(np.float32)


def stft(y: np.ndarray, n_fft: int, hop: int) -> np.ndarray:
    """Equivalente a librosa.stft(center=True, pad_mode='constant', window='hann' periódica)."""
    window = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(n_fft) / n_fft)
    pad = n_fft // 2
    yp = np.pad(y.astype(np.float64), (pad, pad), mode="constant")
    n_frames = 1 + (len(yp) - n_fft) // hop
    idx = np.arange(n_fft)[None, :] + hop * np.arange(n_frames)[:, None]
    return np.fft.rfft(yp[idx] * window[None, :], axis=1).T  # (freq, frames)


def istft(spec: np.ndarray, n_fft: int, hop: int, length: int) -> np.ndarray:
    window = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(n_fft) / n_fft)
    frames = np.fft.irfft(spec.T, n=n_fft, axis=1) * window[None, :]
    total = n_fft + hop * (frames.shape[0] - 1)
    out = np.zeros(total)
    wsum = np.zeros(total)
    for i, fr in enumerate(frames):
        out[i * hop : i * hop + n_fft] += fr
        wsum[i * hop : i * hop + n_fft] += window**2
    out = out / np.maximum(wsum, 1e-8)
    pad = n_fft // 2
    return out[pad : pad + length].astype(np.float32)


_MEL = None


def wav2lip_melspectrogram(wav: np.ndarray) -> np.ndarray:
    """Mel do LatentSync/Wav2Lip: pré-ênfase 0,97, n_fft 800, hop 200, 80 bandas 55–7600 Hz, dB simétrico ±4."""
    global _MEL
    if _MEL is None:
        _MEL = mel_basis()
    y = np.append(wav[0], wav[1:] - 0.97 * wav[:-1]).astype(np.float64)
    spec = np.abs(stft(y, 800, 200))
    mel = _MEL.astype(np.float64) @ spec
    s = 20 * np.log10(np.maximum(1e-5, mel)) - 20
    return np.clip(8.0 * ((s + 100) / 100) - 4.0, -4.0, 4.0).astype(np.float32)


def isolate_center_vocal(stereo: np.ndarray) -> tuple[np.ndarray, str]:
    """Voz estimada por subtração espectral do canal lateral (DSP). Honesto: não é separação neural."""
    if stereo.ndim != 2 or stereo.shape[1] < 2:
        return stereo.reshape(-1).astype(np.float32), "mono_no_separation"
    left, right = stereo[:, 0].astype(np.float64), stereo[:, 1].astype(np.float64)
    if np.max(np.abs(left - right)) < 1e-4:
        return ((left + right) / 2).astype(np.float32), "mono_no_separation"
    n_fft, hop = 1024, 256
    mid, side = stft((left + right) / 2, n_fft, hop), stft((left - right) / 2, n_fft, hop)
    freqs = np.linspace(0, SR / 2, 1 + n_fft // 2)
    mag_mid, mag_side = np.abs(mid), np.abs(side)
    mask = np.clip((mag_mid - 1.2 * mag_side) / np.maximum(mag_mid, 1e-9), 0.0, 1.0)
    band = ((freqs >= 120) & (freqs <= 7000)).astype(np.float64)[:, None]
    vocal = istft(mid * mask * band, n_fft, hop, len(left))
    return vocal, "stereo_center_spectral_dsp"


def frame_rms_db(signal: np.ndarray, n_frames: int, offset_samples: int) -> np.ndarray:
    """RMS em dBFS por quadro de vídeo (25 fps), com o áudio deslocado para a linha do tempo do vídeo."""
    spf = SR // FPS
    out = np.full(n_frames, -120.0, dtype=np.float64)
    for i in range(n_frames):
        a = i * spf - offset_samples
        b = a + spf
        if b <= 0 or a >= len(signal):
            continue
        seg = signal[max(a, 0) : min(b, len(signal))]
        if len(seg):
            out[i] = 20 * math.log10(max(1e-6, float(np.sqrt(np.mean(seg.astype(np.float64) ** 2)))))
    return out


# ----------------------------------------------------------------------------------------------- rosto

# Pontos do MediaPipe Face Mesh (478). Imagem-esquerda = lado direito do cantor.
BROW_IMG_LEFT = [70, 63, 105, 66, 107]
BROW_IMG_RIGHT = [300, 293, 334, 296, 336]
NOSE_MID = [195, 5, 4]
EYE_OUTER = (33, 263)
LIP_INNER = (13, 14)
MOUTH_CORNERS = (61, 291)
# Gabarito do LatentSync (AlignRestore, 3 pontos, resolução 256).
_RATIO = 2.8
TEMPLATE = np.array([[17.0, 20.0], [58.0, 20.0], [37.5, 40.0]]) * _RATIO
FACE_W, FACE_H = int(75 * _RATIO), int(100 * _RATIO)  # 210 x 280


def similarity_from_points(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    """Transformação de similaridade (Umeyama), igual à `transformation_from_points` do LatentSync."""
    c1, c2 = src.mean(0), dst.mean(0)
    p1, p2 = src - c1, dst - c2
    s1, s2 = p1.std(), p2.std()
    p1, p2 = p1 / s1, p2 / s2
    u, _, vt = np.linalg.svd(p1.T @ p2)
    r = (u @ vt).T
    if np.linalg.det(r) < 0:
        vt[-1, :] *= -1
        r = (u @ vt).T
    sr = (s2 / s1) * r
    t = c2.reshape(2, 1) - sr @ c1.reshape(2, 1)
    return np.hstack([sr, t])


class FaceTracker:
    """Rastreamento por região de interesse.

    O detector do Face Landmarker (BlazeFace de curto alcance) reduz a imagem inteira para 128 px: em planos médios
    16:9 o rosto fica pequeno demais. Por isso: (1) sem rosto conhecido, busca em blocos quadrados sobrepostos;
    (2) com rosto conhecido, analisa só um recorte quadrado em volta do último rosto (≈2,2× o tamanho dele).
    """

    def __init__(self, model_path: str):
        import mediapipe as mp
        from mediapipe.tasks.python import BaseOptions, vision

        self._mp = mp
        opts = vision.FaceLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=model_path),
            running_mode=vision.RunningMode.IMAGE,
            num_faces=2,
            min_face_detection_confidence=0.4,
            min_face_presence_confidence=0.4,
            output_face_blendshapes=True,
        )
        self._lm = vision.FaceLandmarker.create_from_options(opts)
        self._roi = None  # (x0, y0, size)
        self.mode_counts = {"roi": 0, "full": 0, "tiles": 0, "miss": 0}

    def _detect(self, rgb: np.ndarray, x0: int, y0: int, size: int | None):
        h, w = rgb.shape[:2]
        if size is None:
            crop, cw, ch = rgb, w, h
        else:
            crop = np.ascontiguousarray(rgb[y0 : y0 + size, x0 : x0 + size])
            ch, cw = crop.shape[:2]
            x0, y0 = x0, y0
        img = self._mp.Image(image_format=self._mp.ImageFormat.SRGB, data=crop)
        res = self._lm.detect(img)
        if not res.face_landmarks:
            return None
        best, best_area = None, -1.0
        for i, lms in enumerate(res.face_landmarks):
            pts = np.array([[x0 + p.x * cw, y0 + p.y * ch] for p in lms], dtype=np.float64)
            area = float(np.ptp(pts[:, 0]) * np.ptp(pts[:, 1]))
            if area > best_area:
                best, best_area = (i, pts), area
        i, pts = best
        blend = {}
        if res.face_blendshapes and i < len(res.face_blendshapes):
            blend = {c.category_name: float(c.score) for c in res.face_blendshapes[i]}
        return pts, blend, len(res.face_landmarks), best_area

    def _roi_from(self, pts: np.ndarray, w: int, h: int):
        cx, cy = pts[:, 0].mean(), pts[:, 1].mean()
        side = max(np.ptp(pts[:, 0]), np.ptp(pts[:, 1])) * 2.2
        side = int(min(max(side, 96), min(w, h)))
        x0 = int(min(max(cx - side / 2, 0), w - side))
        y0 = int(min(max(cy - side / 2, 0), h - side))
        return x0, y0, side

    def __call__(self, rgb: np.ndarray, ts_ms: int):
        h, w = rgb.shape[:2]
        found = None
        if self._roi is not None:
            found = self._detect(rgb, *self._roi)
            if found:
                self.mode_counts["roi"] += 1
        if found is None:
            found = self._detect(rgb, 0, 0, None)
            if found:
                self.mode_counts["full"] += 1
        if found is None:
            side = int(min(h, w) * 0.75)
            step = max(1, side // 2)
            candidates = []
            for y0 in range(0, max(h - side, 0) + 1, step):
                for x0 in range(0, max(w - side, 0) + 1, step):
                    r = self._detect(rgb, x0, y0, side)
                    if r:
                        candidates.append(r)
            if candidates:
                found = max(candidates, key=lambda r: r[3])
                self.mode_counts["tiles"] += 1
        if found is None:
            self._roi = None
            self.mode_counts["miss"] += 1
            return None
        pts, blend, n_faces, _ = found
        self._roi = self._roi_from(pts, w, h)
        return pts, blend, n_faces

    def close(self):
        self._lm.close()


# ----------------------------------------------------------------------------------------------- pipeline

def iter_video_frames(ffmpeg: str, path: str, start: float, end: float, max_width: int):
    info = probe_video(ffmpeg, path)
    w, h = info["width"], info["height"]
    if not w or not h:
        raise RuntimeError("não foi possível ler a resolução do vídeo")
    if w > max_width:
        h = int(round(h * max_width / w / 2) * 2)
        w = max_width
    args = [
        ffmpeg, "-hide_banner", "-loglevel", "error", "-ss", f"{start:.3f}", "-i", path, "-t", f"{end - start:.3f}",
        "-vf", f"fps={FPS},scale={w}:{h}:flags=bicubic", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
    ]
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    size = w * h * 3
    try:
        while True:
            buf = proc.stdout.read(size)
            if len(buf) < size:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape(h, w, 3)
    finally:
        proc.stdout.close()
        proc.wait()


def warp_face(rgb: np.ndarray, pts3: np.ndarray):
    import cv2

    m = similarity_from_points(pts3, TEMPLATE)
    face = cv2.warpAffine(rgb, m, (FACE_W, FACE_H), flags=cv2.INTER_LINEAR, borderValue=(127, 127, 127))
    return cv2.resize(face, (256, 256), interpolation=cv2.INTER_LANCZOS4)


def main_measure(req: dict) -> dict:
    t0 = time.time()
    ffmpeg = req["ffmpegPath"]
    models = Path(req["modelsDir"])
    video = req["videoPath"]
    ref_audio = req["referenceAudioPath"]
    ref_offset = float(req.get("referenceAudioOffsetSec") or 0.0)
    max_off = int(req.get("maxOffsetFrames") or 30)
    stride = int(req.get("windowStrideFrames") or 4)
    threads = int(req.get("threads") or 3)

    vinfo = probe_video(ffmpeg, video)
    if not vinfo["durationSec"]:
        raise RuntimeError("duração do vídeo indisponível")

    stereo = decode_audio(ffmpeg, ref_audio, 2)
    ref_mono = stereo.mean(axis=1).astype(np.float32)
    ref_dur = len(ref_mono) / SR
    if req.get("vocalStemPath"):
        vocal = decode_audio(ffmpeg, req["vocalStemPath"], 1)
        vocal_mode = "provided_stem"
    else:
        vocal, vocal_mode = isolate_center_vocal(stereo)

    start = max(0.0, float(req.get("analysisStartSec") or 0.0), ref_offset)
    end = min(float(req.get("analysisEndSec") or vinfo["durationSec"]), vinfo["durationSec"], ref_offset + ref_dur)
    if end - start < SYNC_FRAMES / FPS:
        raise RuntimeError("janela de análise menor que 16 quadros")

    # Séries de áudio na linha do tempo do vídeo (quadro i = start + i/25).
    n_expected = int(math.floor((end - start) * FPS))
    offset_samples = int(round((ref_offset - start) * SR))
    mix_db = frame_rms_db(ref_mono, n_expected, offset_samples)
    vocal_db = frame_rms_db(vocal, n_expected, offset_samples)

    # Rosto e boca por quadro.
    tracker = FaceTracker(str(models / "face_landmarker.task"))
    crops: list[np.ndarray | None] = []
    per_frame: list[dict] = []
    smooth_pts = None
    previous_rgb = None
    t_face = time.time()
    for i, rgb in enumerate(iter_video_frames(ffmpeg, video, start, end, int(req.get("maxDecodeWidth") or 1920))):
        if i >= n_expected:
            break
        repeated = previous_rgb is not None and np.array_equal(previous_rgb, rgb)
        previous_rgb = rgb
        found = tracker(rgb, int(round(i * 1000 / FPS)))
        if found is None:
            crops.append(None)
            per_frame.append({"face": False, "repeatedFrame": repeated})
            smooth_pts = None
            continue
        pts, blend, n_faces = found
        iod = float(np.linalg.norm(pts[EYE_OUTER[0]] - pts[EYE_OUTER[1]]))
        gap = float(np.linalg.norm(pts[LIP_INNER[0]] - pts[LIP_INNER[1]])) / max(iod, 1e-6)
        width = float(np.linalg.norm(pts[MOUTH_CORNERS[0]] - pts[MOUTH_CORNERS[1]])) / max(iod, 1e-6)
        pts3 = np.array([pts[BROW_IMG_LEFT].mean(0), pts[BROW_IMG_RIGHT].mean(0), pts[NOSE_MID].mean(0)])
        smooth_pts = pts3 if smooth_pts is None else 0.6 * pts3 + 0.4 * smooth_pts
        crops.append(warp_face(rgb, smooth_pts))
        per_frame.append({
            "face": True,
            "faces": n_faces,
            "repeatedFrame": repeated,
            "iodPx": round(iod, 2),
            "lipGap": round(gap, 4),
            "mouthWidth": round(width, 4),
            "jawOpen": round(blend["jawOpen"], 4) if math.isfinite(blend.get("jawOpen", math.nan)) else None,
        })
    tracker.close()
    tracking_modes = dict(tracker.mode_counts)
    n = len(per_frame)
    face_sec = time.time() - t_face

    # StableSyncNet.
    import onnxruntime as ort

    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    t_sync = time.time()
    v_sess = ort.InferenceSession(str(models / "stable_syncnet_visual.onnx"), so, providers=["CPUExecutionProvider"])
    a_sess = ort.InferenceSession(str(models / "stable_syncnet_audio.onnx"), so, providers=["CPUExecutionProvider"])

    sync_audio_source = "mix" if req.get("audioOverrideSource") == "mix" or vocal_mode == "mono_no_separation" else "vocal"
    sync_signal = ref_mono if sync_audio_source == "mix" else vocal
    # Áudio alinhado ao quadro 0 da análise; zeros fora da cobertura.
    aligned = np.zeros(int((n + 2 * max_off + SYNC_FRAMES + 4) / FPS * SR) + SR, dtype=np.float32)
    lead = max_off * (SR // FPS)  # margem para deslocamentos negativos
    a0 = -offset_samples - lead
    lo, hi = max(a0, 0), min(a0 + len(aligned), len(sync_signal))
    if hi > lo:
        aligned[lo - a0 : hi - a0] = sync_signal[lo:hi]
    mel = wav2lip_melspectrogram(aligned)

    def mel_window(frame_idx: int):
        s = int(MEL_PER_SEC * ((frame_idx + max_off) / FPS))
        w = mel[:, s : s + MEL_WINDOW]
        return w if w.shape[1] == MEL_WINDOW else None

    win_starts = [s for s in range(0, n - SYNC_FRAMES + 1, stride) if all(c is not None for c in crops[s : s + SYNC_FRAMES])]
    windows = []
    audio_cache: dict[int, np.ndarray] = {}
    need_audio = sorted({s + d for s in win_starts for d in range(-max_off, max_off + 1)})
    batch = []
    for idx in need_audio:
        mw = mel_window(idx)
        if mw is not None:
            batch.append((idx, mw))
    for b in range(0, len(batch), 16):
        chunk = batch[b : b + 16]
        emb = a_sess.run(None, {"input": np.stack([c[1][None] for c in chunk]).astype(np.float32)})[0]
        for (idx, _), e in zip(chunk, emb):
            audio_cache[idx] = e
    vis_inputs = []
    for s in win_starts:
        frames = np.stack(crops[s : s + SYNC_FRAMES]).astype(np.float32) / 127.5 - 1.0  # f h w c
        x = frames.transpose(0, 3, 1, 2).reshape(SYNC_FRAMES * 3, 256, 256)[:, 128:, :]
        vis_inputs.append(x)
    vis_emb = []
    for b in range(0, len(vis_inputs), 4):
        vis_emb.extend(v_sess.run(None, {"input": np.stack(vis_inputs[b : b + 4])})[0])
    offsets = list(range(-max_off, max_off + 1))
    for s, ve in zip(win_starts, vis_emb):
        sims = [float(np.dot(ve, audio_cache[s + d])) if (s + d) in audio_cache else None for d in offsets]
        valid = [x for x in sims if x is not None]
        if len(valid) < len(offsets) // 2:
            continue
        best_i = max((i for i, x in enumerate(sims) if x is not None), key=lambda i: sims[i])
        windows.append({
            "startFrame": s,
            "startSec": round(start + s / FPS, 3),
            "endSec": round(start + (s + SYNC_FRAMES) / FPS, 3),
            "simAtZero": round(sims[max_off], 4) if sims[max_off] is not None else None,
            "bestSim": round(sims[best_i], 4),
            "bestOffsetFrames": offsets[best_i],
            "medianSim": round(float(np.median(valid)), 4),
            "vocalDbMean": round(float(np.mean(vocal_db[s : s + SYNC_FRAMES])), 2),
            "sims": [None if x is None else round(x, 4) for x in sims],
        })
    sync_sec = time.time() - t_sync

    # Curva global: média da similaridade por deslocamento nas janelas com voz.
    curve = []
    for j, d in enumerate(offsets):
        vals = [w["sims"][j] for w in windows if w["sims"][j] is not None]
        curve.append(round(float(np.mean(vals)), 4) if vals else None)

    out = {
        "schemaVersion": 1,
        "workerVersion": WORKER_VERSION,
        "status": "measured",
        "inputs": {
            "videoPath": video,
            "videoSha256": sha256_file(video),
            "referenceAudioPath": ref_audio,
            "referenceAudioSha256": sha256_file(ref_audio),
            "vocalStemPath": req.get("vocalStemPath"),
            "vocalStemSha256": sha256_file(req["vocalStemPath"]) if req.get("vocalStemPath") else None,
            "referenceAudioOffsetSec": ref_offset,
            "analysisStartSec": round(start, 3),
            "analysisEndSec": round(end, 3),
        },
        "video": vinfo,
        "referenceAudioDurationSec": round(ref_dur, 3),
        "vocalIsolation": vocal_mode,
        "syncAudioSource": sync_audio_source,
        "fps": FPS,
        "frames": n,
        "faceTrackingModes": tracking_modes,
        "maxOffsetFrames": max_off,
        "windowStrideFrames": stride,
        "series": {
            "mixDb": [round(float(x), 2) for x in mix_db[:n]],
            "vocalDb": [round(float(x), 2) for x in vocal_db[:n]],
            "face": [1 if f["face"] else 0 for f in per_frame],
            "lipGap": [f.get("lipGap") for f in per_frame],
            "jawOpen": [f.get("jawOpen") for f in per_frame],
            "mouthWidth": [f.get("mouthWidth") for f in per_frame],
            "faces": [f.get("faces", 0) for f in per_frame],
            "repeatedFrame": [f["repeatedFrame"] for f in per_frame],
        },
        "syncWindows": windows,
        "globalOffsetCurve": {"offsetsFrames": offsets, "meanSim": curve},
        "timingsSec": {"total": round(time.time() - t0, 2), "face": round(face_sec, 2), "sync": round(sync_sec, 2)},
        "models": {
            "faceLandmarker": {"file": "face_landmarker.task", "sha256": sha256_file(str(models / "face_landmarker.task"))},
            "syncnet": json.loads((models / "stable_syncnet_manifest.json").read_text(encoding="utf-8")),
        },
    }

    ev_dir = req.get("evidenceDir")
    if ev_dir:
        import cv2

        Path(ev_dir).mkdir(parents=True, exist_ok=True)
        picks = [i for i in range(0, n, max(1, n // 6)) if crops[i] is not None][:6]
        if picks:
            strip = np.concatenate([crops[i] for i in picks], axis=1)
            target = str(Path(ev_dir) / "aligned_face_strip.jpg")
            cv2.imwrite(target, cv2.cvtColor(strip, cv2.COLOR_RGB2BGR))
            out["evidence"] = {"alignedFaceStrip": target, "frames": picks}
    return out


def lower_own_priority() -> None:
    """Prioridade abaixo do normal (herdada pelo FFmpeg filho): a avaliação nunca disputa CPU com a interface."""
    if sys.platform == "win32":
        try:
            import ctypes

            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x00004000)
        except Exception:  # noqa: BLE001
            pass
    else:
        try:
            import os

            os.nice(10)
        except Exception:  # noqa: BLE001
            pass


def main() -> int:
    lower_own_priority()
    ap = argparse.ArgumentParser()
    ap.add_argument("--request")
    ap.add_argument("--output")
    ap.add_argument("--probe", action="store_true")
    args = ap.parse_args()
    if args.probe:
        import cv2
        import mediapipe as mp
        import onnxruntime as ort
        from mediapipe.tasks.python import BaseOptions, vision

        if "CPUExecutionProvider" not in ort.get_available_providers():
            raise RuntimeError("ONNX Runtime sem CPUExecutionProvider")
        if not (BaseOptions and vision.FaceLandmarker and vision.FaceLandmarkerOptions):
            raise RuntimeError("MediaPipe sem suporte ao Face Landmarker")
        print(json.dumps({
            "schemaVersion": 1,
            "workerVersion": WORKER_VERSION,
            "pythonVersion": sys.version.split()[0],
            "onnxRuntimeVersion": ort.__version__,
            "mediaPipeVersion": mp.__version__,
            "opencvVersion": cv2.__version__,
            "numpyVersion": np.__version__,
        }))
        return 0
    if not args.request or not args.output:
        ap.error("--request e --output são obrigatórios para medir")
    req = json.loads(Path(args.request).read_text(encoding="utf-8"))
    try:
        result = main_measure(req)
        text = json.dumps(result, ensure_ascii=False, allow_nan=False)
    except Exception as exc:  # falha do avaliador ≠ falha do vídeo
        result = {"schemaVersion": 1, "workerVersion": WORKER_VERSION, "status": "evaluator_failed", "error": f"{type(exc).__name__}: {exc}"}
        text = json.dumps(result, ensure_ascii=False, allow_nan=False)
    Path(args.output).write_text(text, encoding="utf-8")
    return 0 if result.get("status") == "measured" else 2


if __name__ == "__main__":
    sys.exit(main())
