#!/usr/bin/env python3
"""
Atlas Studio — Creative Runtime Vision & Music Worker (Fase 4)
Executa operações estruturadas e isoladas de OpenCV, PySceneDetect e Librosa
dentro do venv compartilhado `python-vision` (executado com `python -I`).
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


def op_probe_env(_req):
    out = {"schemaVersion": 1, "pythonVersion": sys.version.split()[0], "packages": {}}
    for name, modname in [
        ("opencv", "cv2"),
        ("scenedetect", "scenedetect"),
        ("onnxruntime", "onnxruntime"),
        ("numpy", "numpy"),
        ("pillow", "PIL"),
        ("scipy", "scipy"),
        ("librosa", "librosa"),
    ]:
        try:
            mod = __import__(modname)
            out["packages"][name] = getattr(mod, "__version__", "installed")
        except Exception:
            out["packages"][name] = None
    try:
        import onnxruntime as ort
        out["onnxProviders"] = ort.get_available_providers()
    except Exception:
        out["onnxProviders"] = []
    return out


def op_inspect_video_opencv(req):
    import cv2
    import numpy as np

    video_path = str(req["videoPath"])
    sample_count = max(3, min(int(req.get("sampleCount", 12)), 40))
    extract_dir = req.get("extractFramesDir")
    if extract_dir:
        os.makedirs(extract_dir, exist_ok=True)

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise RuntimeError(f"OpenCV não conseguiu abrir o vídeo: {video_path}")

    try:
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        duration_sec = total_frames / fps if fps > 0 and total_frames > 0 else 0.0

        cascade_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
        face_cascade = cv2.CascadeClassifier(cascade_path) if os.path.exists(cascade_path) else None

        if total_frames <= 0:
            indices = [0]
        else:
            step = max(1, total_frames // sample_count)
            indices = list(range(0, total_frames, step))[:sample_count]

        samples = []
        prev_gray_small = None
        motion_scores = []
        sharpness_scores = []
        contrast_scores = []
        brightness_scores = []
        face_detections = 0

        for idx_i, frame_idx in enumerate(indices):
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
            ok, frame = cap.read()
            if not ok or frame is None:
                continue

            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
            brightness = float(np.mean(gray))
            contrast = float(np.std(gray))
            dark_ratio = float(np.mean(gray < 16))
            bright_ratio = float(np.mean(gray > 240))

            small = cv2.resize(gray, (320, 180))
            motion_mag = 0.0
            if prev_gray_small is not None:
                flow = cv2.calcOpticalFlowFarneback(
                    prev_gray_small, small, None, 0.5, 2, 11, 2, 5, 1.1, 0
                )
                mag, _ = cv2.cartToPolar(flow[..., 0], flow[..., 1])
                motion_mag = float(np.mean(mag))
                motion_scores.append(motion_mag)
            prev_gray_small = small

            faces = []
            if face_cascade is not None and not face_cascade.empty():
                detected = face_cascade.detectMultiScale(small, scaleFactor=1.15, minNeighbors=4, minSize=(20, 20))
                for (fx, fy, fw, fh) in detected:
                    faces.append({
                        "x": safe_float(fx / 320.0),
                        "y": safe_float(fy / 180.0),
                        "w": safe_float(fw / 320.0),
                        "h": safe_float(fh / 180.0),
                    })
                if faces:
                    face_detections += 1

            frame_out_path = None
            if extract_dir:
                frame_out_path = os.path.join(extract_dir, f"inspect_{idx_i:03d}_f{frame_idx}.jpg")
                cv2.imwrite(frame_out_path, frame, [int(cv2.IMWRITE_JPEG_QUALITY), 88])

            sharpness_scores.append(sharpness)
            contrast_scores.append(contrast)
            brightness_scores.append(brightness)

            samples.append({
                "frameIndex": frame_idx,
                "timeSec": safe_float(frame_idx / fps if fps > 0 else 0.0),
                "sharpnessLaplacian": safe_float(sharpness),
                "brightnessMean": safe_float(brightness),
                "contrastStd": safe_float(contrast),
                "darkClipRatio": safe_float(dark_ratio),
                "brightClipRatio": safe_float(bright_ratio),
                "motionOpticalFlow": safe_float(motion_mag),
                "faces": faces,
                "extractedFramePath": frame_out_path,
            })

        return {
            "engine": "opencv",
            "opencvVersion": cv2.__version__,
            "videoPath": video_path,
            "width": width,
            "height": height,
            "fps": safe_float(fps),
            "totalFrames": total_frames,
            "durationSec": safe_float(duration_sec),
            "sampledCount": len(samples),
            "summary": {
                "meanSharpness": safe_float(np.mean(sharpness_scores) if sharpness_scores else 0.0),
                "minSharpness": safe_float(np.min(sharpness_scores) if sharpness_scores else 0.0),
                "meanBrightness": safe_float(np.mean(brightness_scores) if brightness_scores else 0.0),
                "meanContrast": safe_float(np.mean(contrast_scores) if contrast_scores else 0.0),
                "meanMotion": safe_float(np.mean(motion_scores) if motion_scores else 0.0),
                "maxMotion": safe_float(np.max(motion_scores) if motion_scores else 0.0),
                "facePresenceRatio": safe_float(face_detections / max(1, len(samples))),
                "likelyBlurry": bool(sharpness_scores and float(np.mean(sharpness_scores)) < 25.0),
            },
            "samples": samples,
        }
    finally:
        cap.release()


def op_detect_scenes_pyscenedetect(req):
    import cv2
    import numpy as np
    from scenedetect import open_video, SceneManager
    from scenedetect.detectors import ContentDetector, AdaptiveDetector

    video_path = str(req["videoPath"])
    threshold = float(req.get("threshold", 27.0))
    use_adaptive = bool(req.get("adaptive", False))
    min_scene_len = max(5, int(req.get("minSceneLenFrames", 12)))

    video = open_video(video_path)
    scene_manager = SceneManager()
    if use_adaptive:
        scene_manager.add_detector(AdaptiveDetector(min_scene_len=min_scene_len))
    else:
        scene_manager.add_detector(ContentDetector(threshold=threshold, min_scene_len=min_scene_len))

    scene_manager.detect_scenes(video=video, show_progress=False)
    scene_list = scene_manager.get_scene_list(start_in_scene=True)

    fps = safe_float(video.frame_rate, 30.0)
    scenes = []
    durations = []
    for idx, (start_tc, end_tc) in enumerate(scene_list):
        start_s = safe_float(start_tc.get_seconds())
        end_s = safe_float(end_tc.get_seconds())
        dur_s = safe_float(max(0.0, end_s - start_s))
        durations.append(dur_s)
        scenes.append({
            "index": idx + 1,
            "startSec": start_s,
            "endSec": end_s,
            "durationSec": dur_s,
            "startFrame": int(start_tc.get_frames()),
            "endFrame": int(end_tc.get_frames()),
        })

    mean_dur = safe_float(np.mean(durations) if durations else 0.0)
    std_dur = safe_float(np.std(durations) if len(durations) > 1 else 0.0)
    repetitive_pacing = bool(len(durations) >= 5 and mean_dur > 0 and (std_dur / mean_dur) < 0.15)

    return {
        "engine": "pyscenedetect",
        "detector": "adaptive" if use_adaptive else "content",
        "threshold": threshold,
        "videoPath": video_path,
        "fps": fps,
        "sceneCount": len(scenes),
        "cutTimestampsSec": [s["startSec"] for s in scenes[1:]],
        "meanShotDurationSec": mean_dur,
        "shotDurationStdDevSec": std_dur,
        "repetitivePacingDetected": repetitive_pacing,
        "scenes": scenes,
    }


def op_track_subject_opencv(req):
    import cv2
    import numpy as np

    video_path = str(req["videoPath"])
    max_frames = max(10, min(int(req.get("maxFrames", 300)), 900))
    sample_stride = max(1, int(req.get("stride", 1)))
    init_roi = req.get("initialRoi")  # {x, y, w, h} normalized 0..1

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise RuntimeError(f"OpenCV não conseguiu abrir o vídeo para rastreamento: {video_path}")

    try:
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 640)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 360)

        cascade_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
        face_cascade = cv2.CascadeClassifier(cascade_path) if os.path.exists(cascade_path) else None

        # Estima região inicial (rosto ou centro-saliente)
        cx, cy, rw, rh = 0.5, 0.45, 0.28, 0.42
        if isinstance(init_roi, dict):
            rw = max(0.05, min(0.95, float(init_roi.get("w", 0.28))))
            rh = max(0.05, min(0.95, float(init_roi.get("h", 0.42))))
            cx = max(rw / 2, min(1.0 - rw / 2, float(init_roi.get("x", 0.36)) + rw / 2))
            cy = max(rh / 2, min(1.0 - rh / 2, float(init_roi.get("y", 0.24)) + rh / 2))

        track = []
        prev_gray = None
        frame_idx = 0
        processed = 0

        while processed < max_frames:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            if frame_idx % sample_stride != 0:
                frame_idx += 1
                continue

            small = cv2.resize(frame, (320, 180))
            gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
            confidence = 0.65
            method = "optical_flow_guided"

            # Reforço por detecção facial quando presente
            if face_cascade is not None and not face_cascade.empty():
                faces = face_cascade.detectMultiScale(gray, scaleFactor=1.15, minNeighbors=4, minSize=(22, 22))
                if len(faces) > 0:
                    # Escolhe rosto de maior área
                    fx, fy, fw, fh = max(faces, key=lambda b: b[2] * b[3])
                    target_cx = (fx + fw * 0.5) / 320.0
                    target_cy = (fy + fh * 0.5) / 180.0
                    target_rw = max(0.14, min(0.6, (fw / 320.0) * 1.8))
                    target_rh = max(0.18, min(0.8, (fh / 180.0) * 2.1))
                    alpha = 0.35 if track else 1.0
                    cx = cx * (1 - alpha) + target_cx * alpha
                    cy = cy * (1 - alpha) + target_cy * alpha
                    rw = rw * (1 - alpha) + target_rw * alpha
                    rh = rh * (1 - alpha) + target_rh * alpha
                    confidence = 0.92
                    method = "face_anchor_ema"
            if prev_gray is not None and method != "face_anchor_ema":
                x0 = int(max(0, (cx - rw / 2) * 320))
                y0 = int(max(0, (cy - rh / 2) * 180))
                x1 = int(min(320, (cx + rw / 2) * 320))
                y1 = int(min(180, (cy + rh / 2) * 180))
                if x1 - x0 >= 12 and y1 - y0 >= 12:
                    flow = cv2.calcOpticalFlowFarneback(
                        prev_gray[y0:y1, x0:x1],
                        gray[y0:y1, x0:x1],
                        None,
                        0.5,
                        2,
                        11,
                        2,
                        5,
                        1.1,
                        0,
                    )
                    dx = float(np.median(flow[..., 0])) / 320.0
                    dy = float(np.median(flow[..., 1])) / 180.0
                    cx = max(rw / 2, min(1.0 - rw / 2, cx + dx * 0.65))
                    cy = max(rh / 2, min(1.0 - rh / 2, cy + dy * 0.65))
                    confidence = 0.78

            prev_gray = gray
            track.append({
                "frameIndex": frame_idx,
                "timeSec": safe_float(frame_idx / fps),
                "x": safe_float(max(0.0, cx - rw / 2)),
                "y": safe_float(max(0.0, cy - rh / 2)),
                "w": safe_float(rw),
                "h": safe_float(rh),
                "centerX": safe_float(cx),
                "centerY": safe_float(cy),
                "confidence": safe_float(confidence),
                "method": method,
            })

            frame_idx += 1
            processed += 1

        xs = [p["centerX"] for p in track]
        ys = [p["centerY"] for p in track]
        return {
            "engine": "opencv_tracker",
            "videoPath": video_path,
            "width": width,
            "height": height,
            "fps": safe_float(fps),
            "trackedFrames": len(track),
            "stability": {
                "centerXStd": safe_float(np.std(xs) if len(xs) > 1 else 0.0),
                "centerYStd": safe_float(np.std(ys) if len(ys) > 1 else 0.0),
                "meanConfidence": safe_float(np.mean([p["confidence"] for p in track]) if track else 0.0),
            },
            "track": track,
        }
    finally:
        cap.release()


def op_analyze_music_librosa(req):
    import librosa
    import numpy as np

    audio_path = str(req["audioPath"])
    max_duration = req.get("maxDurationSec")
    duration_arg = float(max_duration) if max_duration is not None else None

    y, sr = librosa.load(audio_path, sr=22050, mono=True, duration=duration_arg)
    duration_sec = len(y) / float(sr) if sr > 0 else 0.0

    tempo, beat_frames = librosa.beat.beat_track(y=y, sr=sr, trim=False)
    bpm_val = float(tempo[0]) if hasattr(tempo, "__len__") else float(tempo)
    beat_times = librosa.frames_to_time(beat_frames, sr=sr).tolist()
    downbeats = beat_times[::4]

    onset_env = librosa.onset.onset_strength(y=y, sr=sr)
    onset_frames = librosa.onset.onset_detect(onset_envelope=onset_env, sr=sr, backtrack=False)
    onset_times = librosa.frames_to_time(onset_frames, sr=sr).tolist()

    rms = librosa.feature.rms(y=y)[0]
    centroid = librosa.feature.spectral_centroid(y=y, sr=sr)[0]
    rms_times = librosa.frames_to_time(np.arange(len(rms)), sr=sr)
    max_rms = float(np.max(rms)) if len(rms) > 0 else 1.0
    max_rms = max(max_rms, 1e-6)

    # Curva agregada por janela de 0.5s para orientar ritmo, partículas e arcos visuais
    step_sec = 0.5
    energy_curve = []
    t = 0.0
    while t < duration_sec:
        mask = (rms_times >= t) & (rms_times < t + step_sec)
        if np.any(mask):
            e = float(np.mean(rms[mask])) / max_rms
            c = float(np.mean(centroid[mask]))
        else:
            e = 0.0
            c = 0.0
        energy_curve.append({
            "timeSec": safe_float(t),
            "energyNorm": safe_float(min(1.0, e)),
            "spectralCentroidHz": safe_float(c),
        })
        t += step_sec

    energies = [p["energyNorm"] for p in energy_curve]
    p75 = float(np.percentile(energies, 75)) if energies else 0.7
    p25 = float(np.percentile(energies, 25)) if energies else 0.25

    climax_windows = [p["timeSec"] for p in energy_curve if p["energyNorm"] >= max(0.72, p75)]
    pause_windows = [p["timeSec"] for p in energy_curve if p["energyNorm"] <= min(0.22, p25)]

    # Pontos de corte artísticos recomendados (apenas transições expressivas / downbeats de alta novidade, nunca toda batida!)
    novelty_norm = onset_env / max(float(np.max(onset_env)), 1e-6) if len(onset_env) else onset_env
    artistic_markers = []
    last_marker = -4.0
    for bt in downbeats:
        if bt - last_marker < 2.2:
            continue
        frame_pos = int(min(len(novelty_norm) - 1, max(0, librosa.time_to_frames(bt, sr=sr))))
        strength = float(novelty_norm[frame_pos]) if len(novelty_norm) else 0.5
        if strength >= 0.35 or (bt - last_marker >= 6.0):
            artistic_markers.append({
                "timeSec": safe_float(bt),
                "strength": safe_float(strength),
                "kind": "climax_accent" if strength >= 0.7 else "musical_phrase_downbeat",
            })
            last_marker = bt

    return {
        "engine": "librosa",
        "librosaVersion": librosa.__version__,
        "audioPath": audio_path,
        "sampleRate": sr,
        "durationSec": safe_float(duration_sec),
        "bpm": safe_float(bpm_val),
        "beatCount": len(beat_times),
        "beatsSec": [safe_float(x) for x in beat_times[:400]],
        "downbeatsSec": [safe_float(x) for x in downbeats[:120]],
        "onsetCount": len(onset_times),
        "strongOnsetsSec": [safe_float(x) for x in onset_times[:240]],
        "energyCurve": energy_curve,
        "climaxTimestampsSec": climax_windows[:40],
        "lowEnergyPausesSec": pause_windows[:40],
        "artisticCutMarkers": artistic_markers,
        "editorialGuidance": "Sincronizar cortes e crescimento visual às frases, downbeats expressivos e clímax — evitar cortes mecânicos em todas as batidas.",
    }


OPS = {
    "probe_env": op_probe_env,
    "inspect_video_opencv": op_inspect_video_opencv,
    "detect_scenes_pyscenedetect": op_detect_scenes_pyscenedetect,
    "track_subject_opencv": op_track_subject_opencv,
    "analyze_music_librosa": op_analyze_music_librosa,
}


def main():
    parser = argparse.ArgumentParser(description="Atlas Creative Runtime Vision & Music Worker")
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
            raise ValueError(f"Operação desconhecida: {op}")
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
