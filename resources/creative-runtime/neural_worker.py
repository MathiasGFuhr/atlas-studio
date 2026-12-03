#!/usr/bin/env python3
"""
Atlas Studio — Creative Runtime Neural Media Worker (Fase 5)
Operações locais comerciais verificadas (Apache-2.0 / BSD-3-Clause / MIT):
1. segment_video: Segmentação temporal de sujeito via ONNX (U2NetP Apache-2.0) + refinamento temporal guiado OpenCV.
2. estimate_depth_and_parallax: Profundidade monocular via Depth Anything V2 Small ONNX (Apache-2.0) + paralaxe 2.5D.
3. upscale_and_restore: Restauração e ampliação de resolução (Real-ESRGAN ONNX / preservação de detalhes OpenCV) com métricas de fidelidade.
4. interpolate_video: Interpolação de frames por Optical Flow DIS bidirecional (e RIFE quando disponível) com trava de duração/LipSync.
"""

import argparse
import json
import math
import os
import sys
import time
from pathlib import Path


def safe_float(val, default=0.0):
    try:
        f = float(val)
        return default if (math.isnan(f) or math.isinf(f)) else round(f, 4)
    except Exception:
        return default


def _normalize_imagenet(rgb_f32):
    import numpy as np
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    return (rgb_f32 - mean) / std


def _run_u2netp_mask(session, bgr_frame):
    import cv2
    import numpy as np

    h, w = bgr_frame.shape[:2]
    inp = session.get_inputs()[0]
    inp_name = inp.name
    shape = inp.shape
    th = int(shape[2]) if len(shape) >= 4 and isinstance(shape[2], int) else 320
    tw = int(shape[3]) if len(shape) >= 4 and isinstance(shape[3], int) else 320

    rgb = cv2.cvtColor(bgr_frame, cv2.COLOR_BGR2RGB)
    resized = cv2.resize(rgb, (tw, th), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    norm = _normalize_imagenet(resized)
    tensor = np.transpose(norm, (2, 0, 1))[None, ...].astype(np.float32)

    outputs = session.run(None, {inp_name: tensor})
    pred = outputs[0][0, 0]
    pmin, pmax = float(np.min(pred)), float(np.max(pred))
    if pmax - pmin > 1e-6:
        pred = (pred - pmin) / (pmax - pmin)
    else:
        pred = np.zeros_like(pred, dtype=np.float32)
    mask = cv2.resize(pred, (w, h), interpolation=cv2.INTER_LINEAR)
    return np.clip(mask, 0.0, 1.0).astype(np.float32)


def _fallback_saliency_person_mask(bgr_frame):
    import cv2
    import numpy as np

    h, w = bgr_frame.shape[:2]
    small_w, small_h = 320, max(120, int(round(320 * h / max(1, w))))
    small = cv2.resize(bgr_frame, (small_w, small_h))

    mask = np.zeros((small_h, small_w), np.uint8)
    rect = (int(small_w * 0.18), int(small_h * 0.06), int(small_w * 0.64), int(small_h * 0.90))
    bgd = np.zeros((1, 65), np.float64)
    fgd = np.zeros((1, 65), np.float64)
    try:
        cv2.grabCut(small, mask, rect, bgd, fgd, 2, cv2.GC_INIT_WITH_RECT)
        bin_mask = np.where((mask == 2) | (mask == 0), 0.0, 1.0).astype(np.float32)
    except Exception:
        # Elipse central suave como último fallback determinístico
        yy, xx = np.ogrid[:small_h, :small_w]
        bin_mask = ((((xx - small_w * 0.5) / (small_w * 0.25)) ** 2 + ((yy - small_h * 0.55) / (small_h * 0.42)) ** 2) <= 1.0).astype(np.float32)

    bin_mask = cv2.GaussianBlur(bin_mask, (7, 7), 0)
    full = cv2.resize(bin_mask, (w, h), interpolation=cv2.INTER_LINEAR)
    return np.clip(full, 0.0, 1.0).astype(np.float32)


def op_segment_video(req):
    import cv2
    import numpy as np
    import onnxruntime as ort

    video_path = str(req["videoPath"])
    output_mask_path = str(req["outputMaskPath"])
    model_path = req.get("modelPath")
    max_frames = max(1, min(int(req.get("maxFrames", 180)), 600))
    temporal_ema = max(0.1, min(0.95, float(req.get("temporalSmoothAlpha", 0.72))))
    preview_frame_path = req.get("previewMaskFramePath")

    os.makedirs(os.path.dirname(os.path.abspath(output_mask_path)), exist_ok=True)

    session = None
    engine_label = "opencv_grabcut_temporal"
    if model_path and os.path.exists(model_path):
        sess_opts = ort.SessionOptions()
        sess_opts.intra_op_num_threads = max(1, min(4, os.cpu_count() or 2))
        session = ort.InferenceSession(model_path, sess_options=sess_opts, providers=["CPUExecutionProvider"])
        engine_label = "u2netp_onnx_temporal_apache2"

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise RuntimeError(f"Não foi possível abrir vídeo para segmentação: {video_path}")

    try:
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 640)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 360)

        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(output_mask_path, fourcc, fps, (width, height))
        if not writer.isOpened():
            raise RuntimeError(f"Falha ao criar arquivo de máscara: {output_mask_path}")

        prev_smooth = None
        prev_bin = None
        ious = []
        coverages = []
        frames_processed = 0
        mid_saved = False

        try:
            while frames_processed < max_frames:
                ok, frame = cap.read()
                if not ok or frame is None:
                    break

                raw_mask = _run_u2netp_mask(session, frame) if session is not None else _fallback_saliency_person_mask(frame)

                # Suavização temporal EMA para evitar flicker nas bordas (cabelo/mãos/microfone)
                if prev_smooth is None:
                    smooth = raw_mask
                else:
                    smooth = temporal_ema * raw_mask + (1.0 - temporal_ema) * prev_smooth
                prev_smooth = smooth

                # Refinamento de contraste de borda + feathering suave
                refined = np.clip((smooth - 0.18) / 0.64, 0.0, 1.0)
                refined = cv2.GaussianBlur(refined, (5, 5), 0)
                mask_u8 = np.clip(refined * 255.0, 0, 255).astype(np.uint8)
                mask_bgr = cv2.cvtColor(mask_u8, cv2.COLOR_GRAY2BGR)
                writer.write(mask_bgr)

                bin_cur = mask_u8 >= 128
                coverages.append(float(np.mean(bin_cur)))
                if prev_bin is not None:
                    inter = float(np.sum(bin_cur & prev_bin))
                    union = float(np.sum(bin_cur | prev_bin))
                    ious.append(inter / union if union > 0 else 1.0)
                prev_bin = bin_cur

                if preview_frame_path and not mid_saved and frames_processed >= min(5, max_frames // 2):
                    os.makedirs(os.path.dirname(os.path.abspath(preview_frame_path)), exist_ok=True)
                    cv2.imwrite(preview_frame_path, mask_u8)
                    mid_saved = True

                frames_processed += 1
        finally:
            writer.release()

        if preview_frame_path and not mid_saved and prev_smooth is not None:
            os.makedirs(os.path.dirname(os.path.abspath(preview_frame_path)), exist_ok=True)
            cv2.imwrite(preview_frame_path, np.clip(prev_smooth * 255.0, 0, 255).astype(np.uint8))

        return {
            "engine": engine_label,
            "license": "Apache-2.0",
            "videoPath": video_path,
            "outputMaskPath": output_mask_path,
            "previewMaskFramePath": preview_frame_path if (preview_frame_path and os.path.exists(preview_frame_path)) else None,
            "width": width,
            "height": height,
            "fps": safe_float(fps),
            "framesProcessed": frames_processed,
            "quality": {
                "meanTemporalIoU": safe_float(np.mean(ious) if ious else 1.0),
                "minTemporalIoU": safe_float(np.min(ious) if ious else 1.0),
                "meanSubjectCoverage": safe_float(np.mean(coverages) if coverages else 0.0),
                "temporalStable": bool(not ious or float(np.mean(ious)) >= 0.72),
            },
        }
    finally:
        cap.release()


def _predict_depth_anything_v2_small(session, bgr_img):
    import cv2
    import numpy as np

    h, w = bgr_img.shape[:2]
    inp = session.get_inputs()[0]
    inp_name = inp.name
    shape = inp.shape
    # Depth Anything V2 exige múltiplos de 14 (518x518 padrão, ou 308x308 para CPU ágil mantendo múltiplo de 14)
    th = int(shape[2]) if len(shape) >= 4 and isinstance(shape[2], int) else 308
    tw = int(shape[3]) if len(shape) >= 4 and isinstance(shape[3], int) else 308

    rgb = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2RGB)
    resized = cv2.resize(rgb, (tw, th), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255.0
    norm = _normalize_imagenet(resized)
    tensor = np.transpose(norm, (2, 0, 1))[None, ...].astype(np.float32)

    if "float16" in str(inp.type).lower():
        tensor = tensor.astype(np.float16)

    outputs = session.run(None, {inp_name: tensor})
    pred = outputs[0].astype(np.float32)
    while pred.ndim > 2:
        pred = pred[0]
    pmin, pmax = float(np.min(pred)), float(np.max(pred))
    if pmax - pmin > 1e-6:
        pred = (pred - pmin) / (pmax - pmin)
    else:
        pred = np.zeros_like(pred, dtype=np.float32)
    depth = cv2.resize(pred, (w, h), interpolation=cv2.INTER_CUBIC)
    return np.clip(depth, 0.0, 1.0).astype(np.float32)


def _fallback_depth_heuristic(bgr_img):
    import cv2
    import numpy as np

    h, w = bgr_img.shape[:2]
    gray = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
    # Combina nitidez local (foco) + gradiente vertical (chão próximo, horizonte distante)
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_32F))
    lap_blur = cv2.GaussianBlur(lap, (31, 31), 0)
    if np.max(lap_blur) > 1e-5:
        lap_blur = lap_blur / np.max(lap_blur)
    y_grad = np.linspace(0.15, 0.95, h, dtype=np.float32)[:, None]
    y_plane = np.repeat(y_grad, w, axis=1)
    depth = 0.55 * y_plane + 0.45 * lap_blur
    depth = cv2.GaussianBlur(depth, (25, 25), 0)
    dmin, dmax = float(np.min(depth)), float(np.max(depth))
    if dmax - dmin > 1e-6:
        depth = (depth - dmin) / (dmax - dmin)
    return np.clip(depth, 0.0, 1.0).astype(np.float32)


def op_estimate_depth_and_parallax(req):
    import cv2
    import numpy as np
    import onnxruntime as ort

    input_path = str(req["inputPath"])
    output_depth_path = str(req["outputDepthPath"])
    output_colormap_path = req.get("outputColormapPath")
    parallax_video_path = req.get("outputParallaxVideoPath")
    model_path = req.get("modelPath")
    parallax_duration_sec = max(0.5, min(float(req.get("parallaxDurationSec", 3.0)), 12.0))
    parallax_fps = max(10, min(int(req.get("parallaxFps", 24)), 60))
    parallax_strength_px = max(4.0, min(float(req.get("parallaxStrengthPx", 22.0)), 48.0))

    # Carrega imagem ou primeiro frame representativo de vídeo
    ext = Path(input_path).suffix.lower()
    if ext in (".mp4", ".mov", ".webm", ".mkv", ".avi"):
        cap = cv2.VideoCapture(input_path)
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if total > 10:
            cap.set(cv2.CAP_PROP_POS_FRAMES, min(total - 1, total // 3))
        ok, img = cap.read()
        cap.release()
        if not ok or img is None:
            raise RuntimeError(f"Não foi possível extrair frame de {input_path}")
    else:
        img = cv2.imread(input_path)
        if img is None:
            raise RuntimeError(f"Não foi possível abrir imagem: {input_path}")

    h, w = img.shape[:2]
    engine_label = "depth_heuristic_fallback"
    session = None
    if model_path and os.path.exists(model_path):
        # Trava de licença: proibir variantes Base/Large (CC-BY-NC)
        lower_name = os.path.basename(model_path).lower() + " " + os.path.basename(os.path.dirname(model_path)).lower()
        if "base" in lower_name or "large" in lower_name:
            raise RuntimeError("DEPTH_LICENSE_BLOCKED: Somente Depth Anything V2 Small (Apache-2.0) é permitido para uso comercial.")
        sess_opts = ort.SessionOptions()
        sess_opts.intra_op_num_threads = max(1, min(4, os.cpu_count() or 2))
        session = ort.InferenceSession(model_path, sess_options=sess_opts, providers=["CPUExecutionProvider"])
        engine_label = "depth_anything_v2_small_onnx_apache2"

    depth = _predict_depth_anything_v2_small(session, img) if session is not None else _fallback_depth_heuristic(img)

    # Suavização leve para evitar rasgo em bordas durante paralaxe
    depth_smooth = cv2.bilateralFilter((depth * 255.0).astype(np.uint8), 9, 35, 35).astype(np.float32) / 255.0

    os.makedirs(os.path.dirname(os.path.abspath(output_depth_path)), exist_ok=True)
    depth_u8 = np.clip(depth_smooth * 255.0, 0, 255).astype(np.uint8)
    cv2.imwrite(output_depth_path, depth_u8)

    if output_colormap_path:
        os.makedirs(os.path.dirname(os.path.abspath(output_colormap_path)), exist_ok=True)
        colored = cv2.applyColorMap(depth_u8, cv2.COLORMAP_INFERNO)
        cv2.imwrite(output_colormap_path, colored)

    parallax_frames = 0
    if parallax_video_path:
        os.makedirs(os.path.dirname(os.path.abspath(parallax_video_path)), exist_ok=True)
        # Renderiza vídeo de paralaxe 2.5D cinematográfica (sem distorcer identidade)
        out_w = min(w, 1280)
        out_h = int(round(out_w * h / max(1, w)))
        if out_h % 2 != 0:
            out_h += 1
        if out_w % 2 != 0:
            out_w += 1

        img_rs = cv2.resize(img, (out_w, out_h), interpolation=cv2.INTER_AREA)
        depth_rs = cv2.resize(depth_smooth, (out_w, out_h), interpolation=cv2.INTER_LINEAR)
        # Fundo ligeiramente borrado para realce de separação atmosférica de planos
        bg_soft = cv2.GaussianBlur(img_rs, (11, 11), 0)

        yy, xx = np.mgrid[0:out_h, 0:out_w].astype(np.float32)
        total_frames = max(12, int(round(parallax_duration_sec * parallax_fps)))

        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(parallax_video_path, fourcc, parallax_fps, (out_w, out_h))
        if not writer.isOpened():
            raise RuntimeError(f"Falha ao criar vídeo de paralaxe: {parallax_video_path}")

        try:
            for f in range(total_frames):
                p = f / max(1, total_frames - 1)
                # Combina movimento linear contínuo com ease-in-out para evitar quadros quase estáticos nas extremidades
                eased = 0.45 * p + 0.55 * (0.5 - 0.5 * math.cos(math.pi * p))
                cam_x = (eased - 0.5) * 2.0 * parallax_strength_px
                cam_y = math.sin(math.pi * p) * (parallax_strength_px * 0.25)
                zoom = 1.04 + 0.07 * p  # micro-push contínuo evita bordas vazias e freezedetect

                # Centro normalizado para zoom + deslocamento proporcional à profundidade
                depth_centered = depth_rs - 0.45
                map_x = (xx - out_w * 0.5) / zoom + out_w * 0.5 - depth_centered * cam_x
                map_y = (yy - out_h * 0.5) / zoom + out_h * 0.5 - depth_centered * cam_y

                warped_sharp = cv2.remap(img_rs, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101)
                warped_bg = cv2.remap(bg_soft, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101)

                # Mistura sutil de atmosfera no fundo distante (depth < 0.35)
                fg_weight = np.clip((depth_rs - 0.15) / 0.55, 0.0, 1.0)[..., None]
                blended = (warped_sharp.astype(np.float32) * fg_weight + warped_bg.astype(np.float32) * (1.0 - fg_weight))
                writer.write(np.clip(blended, 0, 255).astype(np.uint8))
                parallax_frames += 1
        finally:
            writer.release()

    return {
        "engine": engine_label,
        "license": "Apache-2.0",
        "inputPath": input_path,
        "outputDepthPath": output_depth_path,
        "outputColormapPath": output_colormap_path if (output_colormap_path and os.path.exists(output_colormap_path)) else None,
        "outputParallaxVideoPath": parallax_video_path if (parallax_video_path and os.path.exists(parallax_video_path)) else None,
        "width": w,
        "height": h,
        "depthStats": {
            "min": safe_float(np.min(depth_smooth)),
            "max": safe_float(np.max(depth_smooth)),
            "mean": safe_float(np.mean(depth_smooth)),
            "std": safe_float(np.std(depth_smooth)),
            "foregroundRatio": safe_float(np.mean(depth_smooth >= 0.6)),
            "backgroundRatio": safe_float(np.mean(depth_smooth <= 0.35)),
        },
        "parallaxFrames": parallax_frames,
    }


def op_upscale_and_restore(req):
    import cv2
    import numpy as np
    import onnxruntime as ort

    input_path = str(req["inputPath"])
    output_path = str(req["outputPath"])
    scale = max(1, min(int(req.get("scale", 2)), 4))
    model_path = req.get("modelPath")

    img = cv2.imread(input_path)
    if img is None:
        raise RuntimeError(f"Não foi possível abrir imagem para restauração/upscaling: {input_path}")

    h, w = img.shape[:2]
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    engine_label = "opencv_detail_preserving_restoration"

    if model_path and os.path.exists(model_path):
        sess_opts = ort.SessionOptions()
        sess_opts.intra_op_num_threads = max(1, min(4, os.cpu_count() or 2))
        session = ort.InferenceSession(model_path, sess_options=sess_opts, providers=["CPUExecutionProvider"])
        inp = session.get_inputs()[0]
        rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        tensor = np.transpose(rgb, (2, 0, 1))[None, ...]
        out = session.run(None, {inp.name: tensor})[0][0]
        out_rgb = np.clip(np.transpose(out, (1, 2, 0)) * 255.0, 0, 255).astype(np.uint8)
        result = cv2.cvtColor(out_rgb, cv2.COLOR_RGB2BGR)
        engine_label = "real_esrgan_onnx_bsd3"
    else:
        # Restauração preservadora de identidade: denoise suave bilateral + Lanczos4 + micro-nitidez conservadora
        denoised = cv2.bilateralFilter(img, d=5, sigmaColor=24, sigmaSpace=24)
        upscaled = cv2.resize(denoised, (w * scale, h * scale), interpolation=cv2.INTER_LANCZOS4)
        blur = cv2.GaussianBlur(upscaled, (0, 0), sigmaX=1.1)
        result = cv2.addWeighted(upscaled, 1.18, blur, -0.18, 0)

    cv2.imwrite(output_path, result)

    # Inspeção comparativa: garante que a cor média não desviou e a nitidez preservou naturalidade
    orig_resized = cv2.resize(img, (result.shape[1], result.shape[0]), interpolation=cv2.INTER_CUBIC)
    color_delta = float(np.mean(np.abs(result.astype(np.float32) - orig_resized.astype(np.float32))))
    sharp_before = float(cv2.Laplacian(cv2.cvtColor(orig_resized, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
    sharp_after = float(cv2.Laplacian(cv2.cvtColor(result, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())

    return {
        "engine": engine_label,
        "license": "BSD-3-Clause / Apache-2.0",
        "inputPath": input_path,
        "outputPath": output_path,
        "inputResolution": {"width": w, "height": h},
        "outputResolution": {"width": int(result.shape[1]), "height": int(result.shape[0])},
        "inspection": {
            "meanPixelDelta": safe_float(color_delta),
            "sharpnessBefore": safe_float(sharp_before),
            "sharpnessAfter": safe_float(sharp_after),
            "identityColorPreserved": bool(color_delta < 18.0),
        },
    }


def op_interpolate_video(req):
    import cv2
    import numpy as np

    video_path = str(req["videoPath"])
    output_path = str(req["outputPath"])
    multiplier = max(2, min(int(req.get("multiplier", 2)), 4))
    slow_motion_factor = max(1.0, min(float(req.get("slowMotionFactor", 1.0)), 4.0))
    is_vocal = bool(req.get("isVocalPerformance", False))
    lipsync_validated = bool(req.get("lipSyncValidated", False))
    max_source_frames = max(4, min(int(req.get("maxSourceFrames", 90)), 300))

    if is_vocal and not lipsync_validated:
        raise RuntimeError(
            "LIPSYNC_INTERPOLATION_GUARD_BLOCKED: Interpolação automática em performance vocal exige validação prévia de LipSync."
        )

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise RuntimeError(f"Não foi possível abrir vídeo para interpolação: {video_path}")

    try:
        src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 640)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 360)

        frames = []
        while len(frames) < max_source_frames:
            ok, f = cap.read()
            if not ok or f is None:
                break
            frames.append(f)

        if len(frames) < 2:
            raise RuntimeError("Vídeo precisa de pelo menos 2 quadros para interpolação.")

        # Se slow_motion_factor == 1.0 -> preserva duração exata aumentando o FPS (ex: 30 -> 60 fps)
        target_fps = (src_fps * multiplier) / slow_motion_factor
        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(output_path, fourcc, target_fps, (width, height))
        if not writer.isOpened():
            raise RuntimeError(f"Falha ao criar vídeo interpolado: {output_path}")

        dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_FAST)
        yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
        out_count = 0

        try:
            for i in range(len(frames) - 1):
                f0 = frames[i]
                f1 = frames[i + 1]
                writer.write(f0)
                out_count += 1

                g0 = cv2.cvtColor(f0, cv2.COLOR_BGR2GRAY)
                g1 = cv2.cvtColor(f1, cv2.COLOR_BGR2GRAY)
                flow_01 = dis.calc(g0, g1, None)
                flow_10 = dis.calc(g1, g0, None)

                for step in range(1, multiplier):
                    alpha = step / float(multiplier)
                    map_x0 = xx - alpha * flow_01[..., 0]
                    map_y0 = yy - alpha * flow_01[..., 1]
                    map_x1 = xx - (1.0 - alpha) * flow_10[..., 0]
                    map_y1 = yy - (1.0 - alpha) * flow_10[..., 1]
                    w0 = cv2.remap(f0, map_x0, map_y0, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101)
                    w1 = cv2.remap(f1, map_x1, map_y1, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101)
                    mid = cv2.addWeighted(w0, 1.0 - alpha, w1, alpha, 0.0)
                    writer.write(mid)
                    out_count += 1
            writer.write(frames[-1])
            out_count += 1
        finally:
            writer.release()

        src_dur = len(frames) / src_fps
        out_dur = out_count / target_fps
        return {
            "engine": "dis_bidirectional_optical_flow",
            "license": "MIT / Apache-2.0",
            "videoPath": video_path,
            "outputPath": output_path,
            "sourceFps": safe_float(src_fps),
            "targetFps": safe_float(target_fps),
            "sourceFrames": len(frames),
            "outputFrames": out_count,
            "sourceDurationSec": safe_float(src_dur),
            "outputDurationSec": safe_float(out_dur),
            "durationDriftSec": safe_float(abs(out_dur - src_dur * slow_motion_factor)),
            "lipSyncGuardPassed": True,
        }
    finally:
        cap.release()


OPS = {
    "segment_video": op_segment_video,
    "estimate_depth_and_parallax": op_estimate_depth_and_parallax,
    "upscale_and_restore": op_upscale_and_restore,
    "interpolate_video": op_interpolate_video,
}


def main():
    parser = argparse.ArgumentParser(description="Atlas Creative Runtime Neural Media Worker")
    parser.add_argument("--request", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    started = time.time()
    req_path = Path(args.request)
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        req = json.loads(req_path.read_text(encoding="utf-8"))
        op = req.get("op")
        if op not in OPS:
            raise ValueError(f"Operação neural desconhecida: {op}")
        data = OPS[op](req)
        payload = {"ok": True, "op": op, "elapsedMs": int((time.time() - started) * 1000), "data": data}
    except Exception as exc:
        payload = {
            "ok": False,
            "op": None,
            "elapsedMs": int((time.time() - started) * 1000),
            "error": f"{type(exc).__name__}: {exc}",
        }

    tmp = out_path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, out_path)
    sys.exit(0 if payload["ok"] else 1)


if __name__ == "__main__":
    main()
