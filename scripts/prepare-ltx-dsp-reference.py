"""Prepare a center-DSP candidate and matched full-mix control without touching the master."""

import argparse
import importlib.util
import json
import subprocess
import wave
from pathlib import Path

import numpy as np


def load_worker(worker_path):
    spec = importlib.util.spec_from_file_location("atlas_worker", worker_path)
    if spec is None or spec.loader is None:
        raise ValueError("Worker LipSync não disponível")
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)
    return worker


def resample_mono(ffmpeg, samples, in_rate, out_rate):
    cmd = [
        ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "f32le", "-ac", "1",
        "-ar", str(in_rate), "-i", "pipe:0", "-ar", str(out_rate), "-f", "f32le", "pipe:1",
    ]
    result = subprocess.run(cmd, input=samples.astype("<f4").tobytes(), check=True, capture_output=True)
    return np.frombuffer(result.stdout, dtype="<f4")


def average_energy(signal):
    rms = float(np.sqrt(np.mean(signal ** 2, dtype=np.float64)))
    if not np.isfinite(rms) or rms == 0:
        raise ValueError("WAV ou candidato vocal sem energia verificável")
    return rms


def align_length(signal, original_frames):
    if abs(len(signal) - original_frames) > 4:
        raise ValueError("Conversão de taxa produziu diferença material no número de amostras")
    return np.pad(signal, (0, max(0, original_frames - len(signal))))[:original_frames]


def write_stereo_pcm16(target, samples, sample_rate):
    values = np.rint(samples * 32767).astype("<i2")
    with target.open("xb") as file:
        with wave.open(file, "wb") as output:
            output.setparams((2, 2, sample_rate, 0, "NONE", "PCM"))
            output.writeframes(np.repeat(values, 2).tobytes())


def prepare(args):
    with wave.open(str(args.mix), "rb") as original:
        if original.getnchannels() != 2 or original.getsampwidth() != 2:
            raise ValueError("O DSP de centro exige a mixagem original estéreo em PCM16")
        frames = original.getnframes()
        target_sr = original.getframerate()
    worker = load_worker(args.worker)
    stereo = worker.decode_audio(args.ffmpeg, str(args.mix), 2)
    vocal, isolation = worker.isolate_center_vocal(stereo)
    if isolation != "stereo_center_spectral_dsp":
        raise ValueError("Não há informação lateral utilizável para preparar um stem DSP")

    # Control: same 16k round trip, band, sample count, dual-mono layout and RMS
    # as the candidate. It keeps the center mix without spectral side subtraction.
    mid = stereo.mean(axis=1)
    n_fft, hop = 1024, 256
    bins = np.linspace(0, worker.SR / 2, 1 + n_fft // 2)
    passband = ((bins >= 120) & (bins <= 7000)).astype(np.float32)[:, None]
    filtered_mix = worker.istft(worker.stft(mid, n_fft, hop) * passband, n_fft, hop, len(mid))
    vocal = align_length(resample_mono(args.ffmpeg, vocal, worker.SR, target_sr), frames)
    control = align_length(resample_mono(args.ffmpeg, filtered_mix, worker.SR, target_sr), frames)
    vocal_rms, original_control_rms = average_energy(vocal), average_energy(control)
    peak_target = 10 ** (-1 / 20)
    matched_rms = min(original_control_rms,
                      peak_target * vocal_rms / float(np.max(np.abs(vocal))),
                      peak_target * original_control_rms / float(np.max(np.abs(control))))
    write_stereo_pcm16(args.stem, vocal * (matched_rms / vocal_rms), target_sr)
    write_stereo_pcm16(args.matched_mix, control * (matched_rms / original_control_rms), target_sr)
    return {
        "method": isolation,
        "sampleRate": target_sr,
        "frames": frames,
        "layout": "dual_mono",
        "processingRate": worker.SR,
        "targetRmsDbfs": round(20 * np.log10(matched_rms), 2),
        "stemGainDb": round(20 * np.log10(matched_rms / vocal_rms), 2),
        "mixGainDb": round(20 * np.log10(matched_rms / original_control_rms), 2),
        "limitation": "O centro mantém instrumentos centralizados. Este candidato é diagnóstico, não uma faixa vocal isolada validada.",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--worker", required=True, type=Path)
    parser.add_argument("--ffmpeg", required=True)
    parser.add_argument("--mix", required=True, type=Path)
    parser.add_argument("--stem", required=True, type=Path)
    parser.add_argument("--matched-mix", required=True, type=Path)
    print(json.dumps(prepare(parser.parse_args()), ensure_ascii=True))
