import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ShortsTranscriptSource, TranscriptCue } from '../../../shared/shorts'
import { normalizeLanguageCode } from '../../../shared/shortsLanguage'
import {
  silentProcessManager,
  type ManagedProcessHandle,
} from '../process/SilentProcessManager'
import { buildPythonRuntimeEnv, resolveManagedAudioPython } from '../runtime/pythonDiscovery'

export interface WhisperWordTimestamp {
  word: string
  start: number
  end: number
  probability: number
}

export type VocalEnhancementMode = 'none' | 'dsp_center_vocal' | 'demucs'

export interface LocalAudioTranscribeOptions {
  language?: string | null
  model?: string | null
  /** Modo especializado: `'music'` desativa VAD de fala, usa fallback de temperatura e preserva refrões repetidos. */
  mode?: 'music' | 'speech'
  /** Aplica isolamento vocal STFT centro/banda vocal em memória antes de transcrever (sem alterar o áudio master). */
  vocalEnhance?: boolean
  /** Janela opcional (em segundos) para retranscrição direcionada de trechos ausentes ou com baixa confiança. */
  startSec?: number | null
  endSec?: number | null
  /** Dica lexical curta opcional (usada apenas em passadas direcionadas; nunca usa frases genéricas ecoadas pelo Whisper). */
  vocabHint?: string | null
  /** Prefixo do arquivo JSON temporário de saída para evitar sobrescrita entre passadas. */
  outputFilePrefix?: string | null
}

export interface WhisperBatchWindowSpec {
  startSec: number
  endSec: number
  vocalEnhance?: boolean
  vocabHint?: string | null
}

export interface LocalAudioTranscribeTimings {
  decodeMs: number
  dspMs: number
  modelLoadMs: number
  transcribeMs: number
  totalPythonMs: number
}

export interface LocalAudioTranscribeResult {
  cues: TranscriptCue[]
  words?: WhisperWordTimestamp[]
  source: ShortsTranscriptSource
  language: string | null
  modelUsed?: string | null
  deviceUsed?: 'cpu' | 'cuda' | null
  vocalEnhancementUsed?: VocalEnhancementMode
  timingsMs?: LocalAudioTranscribeTimings | null
  detail?: string | null
}

const activeTranscribeHandles = new Set<ManagedProcessHandle>()
const MAX_CMD_STDIO = 256 * 1024

function appendCapped(current: string, chunk: string): string {
  const next = current + chunk
  return next.length > MAX_CMD_STDIO ? next.slice(-MAX_CMD_STDIO) : next
}

/** Encerra transcrições locais em andamento para não deixar Python/Whisper órfão ao sair. */
export function killActiveTranscribeProcesses() {
  for (const handle of activeTranscribeHandles) {
    try {
      handle.cancel('Encerrando transcrição local ao fechar o Atlas Studio.')
    } catch {
      /* processo já encerrado */
    }
  }
  activeTranscribeHandles.clear()
}

function runCommand(
  command: string,
  args: string[],
  timeoutMs: number,
  options?: { label?: string; trackInMonitor?: boolean },
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const isWhisper =
      /whisper/i.test(command) || args.some((a) => /faster_whisper|whisper/i.test(a))
    const handle = silentProcessManager.spawnManaged({
      command,
      args,
      env: buildPythonRuntimeEnv(),
      category: isWhisper ? 'whisper' : 'python',
      label: options?.label || (isWhisper ? 'Faster Whisper · Transcrição Local' : `Python (${path.basename(command)})`),
      agentOrService: isWhisper ? 'Faster Whisper' : 'Python',
      stageLabel: isWhisper ? 'Transcrevendo áudio silenciosamente...' : 'Executando script Python...',
      trackInMonitor: options?.trackInMonitor ?? isWhisper,
    })
    const child = handle.child
    activeTranscribeHandles.add(handle)
    let settled = false
    let stdout = ''
    let stderr = ''
    const finish = (result: { code: number | null; stdout: string; stderr: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      activeTranscribeHandles.delete(handle)
      resolve(result)
    }
    const timer = setTimeout(() => {
      handle.cancel('Timeout na transcrição local.')
      finish({ code: 1, stdout, stderr: stderr + '\ntimeout' })
    }, timeoutMs)
    child.stdout?.on('data', (buf: Buffer) => {
      stdout = appendCapped(stdout, buf.toString('utf8'))
    })
    child.stderr?.on('data', (buf: Buffer) => {
      stderr = appendCapped(stderr, buf.toString('utf8'))
    })
    child.on('error', () => {
      finish({ code: 1, stdout, stderr })
    })
    child.on('close', (code) => {
      finish({ code, stdout, stderr })
    })
  })
}

async function findOnPath(names: string[]): Promise<string | null> {
  return silentProcessManager.findExecutableOnPath(names, {
    timeoutMs: 8_000,
    ignoreWindowsApps: true,
  })
}

function asCues(value: unknown): TranscriptCue[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const record = item as Record<string, unknown>
      const start = Number(record.start)
      const end = Number(record.end)
      const text = String(record.text ?? '').trim()
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) return null
      return { start, end, text }
    })
    .filter((item): item is TranscriptCue => Boolean(item))
}

function asWords(value: unknown): WhisperWordTimestamp[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const record = item as Record<string, unknown>
      const word = String(record.word ?? '').trim()
      const start = Number(record.start)
      const end = Number(record.end)
      const rawProb = Number(record.probability)
      const probability = Number.isFinite(rawProb) ? Math.max(0, Math.min(1, rawProb)) : 0.75
      if (!word || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
      return { word, start, end, probability }
    })
    .filter((item): item is WhisperWordTimestamp => Boolean(item))
}

export function extractWhisperLanguage(parsed: Record<string, unknown>): string | null {
  const nested = parsed.result && typeof parsed.result === 'object' ? (parsed.result as Record<string, unknown>) : null
  return (
    normalizeLanguageCode(String(parsed.language ?? '')) ||
    normalizeLanguageCode(String(parsed.detected_language ?? '')) ||
    normalizeLanguageCode(String(nested?.language ?? '')) ||
    null
  )
}

export function parseWhisperTranscript(raw: string): {
  cues: TranscriptCue[]
  words: WhisperWordTimestamp[]
  language: string | null
  deviceUsed?: 'cpu' | 'cuda' | null
  vocalEnhancementUsed?: VocalEnhancementMode
  timingsMs?: LocalAudioTranscribeTimings | null
} {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const language = extractWhisperLanguage(parsed)
    const words = asWords(parsed.words)
    const deviceUsed =
      parsed.device === 'cuda' || parsed.device === 'cpu' ? parsed.device : null
    const vocalEnhancementUsed: VocalEnhancementMode =
      parsed.vocalEnhancement === 'dsp_center_vocal' || parsed.vocalEnhancement === 'demucs'
        ? parsed.vocalEnhancement
        : 'none'
    const rawTimings =
      parsed.timingsMs && typeof parsed.timingsMs === 'object'
        ? (parsed.timingsMs as Record<string, unknown>)
        : null
    const timingsMs: LocalAudioTranscribeTimings | null = rawTimings
      ? {
          decodeMs: Number(rawTimings.decodeMs) || 0,
          dspMs: Number(rawTimings.dspMs) || 0,
          modelLoadMs: Number(rawTimings.modelLoadMs) || 0,
          transcribeMs: Number(rawTimings.transcribeMs) || 0,
          totalPythonMs: Number(rawTimings.totalPythonMs) || 0,
        }
      : null
    const segments = asCues(parsed.segments)
    if (segments.length > 0 || words.length > 0) {
      return { cues: segments, words, language, deviceUsed, vocalEnhancementUsed, timingsMs }
    }
    const transcription = Array.isArray(parsed.transcription) ? parsed.transcription : []
    const cues = transcription
      .map((item) => {
        if (!item || typeof item !== 'object') return null
        const record = item as Record<string, unknown>
        const offsets = record.offsets as { from?: number; to?: number } | undefined
        const start = offsets?.from != null ? Number(offsets.from) / 1000 : Number(record.start)
        const end = offsets?.to != null ? Number(offsets.to) / 1000 : Number(record.end)
        const text = String(record.text ?? '').trim()
        if (!Number.isFinite(start) || !Number.isFinite(end) || !text) return null
        return { start, end, text }
      })
      .filter((item): item is TranscriptCue => Boolean(item))
    return { cues, words, language, deviceUsed, vocalEnhancementUsed }
  } catch {
    return { cues: [], words: [], language: null }
  }
}

export function parseWhisperJson(raw: string): TranscriptCue[] {
  return parseWhisperTranscript(raw).cues
}

/**
 * Inspeciona o cache local do HuggingFace/Systran para descobrir quais modelos faster-whisper
 * já estão instalados na máquina do usuário (evita downloads surpresa de vários GB).
 */
export function listCachedFasterWhisperModels(): string[] {
  const candidates: string[] = []
  const hubDir = path.join(os.homedir(), '.cache', 'huggingface', 'hub')
  if (!fs.existsSync(hubDir)) return candidates
  try {
    const entries = fs.readdirSync(hubDir, { withFileTypes: true })
    const names = entries.filter((e) => e.isDirectory()).map((e) => e.name.toLowerCase())
    const checks: Array<[string, RegExp]> = [
      ['turbo', /faster-whisper-large-v3-turbo|whisper-large-v3-turbo/i],
      ['large-v3', /faster-whisper-large-v3(?!-turbo)/i],
      ['medium', /faster-whisper-medium(?!\.en)/i],
      ['small', /faster-whisper-small(?!\.en)/i],
      ['base', /faster-whisper-base(?!\.en)/i],
      ['tiny', /faster-whisper-tiny(?!\.en)/i],
    ]
    for (const [model, re] of checks) {
      if (names.some((n) => re.test(n))) {
        candidates.push(model)
      }
    }
  } catch {
    /* ignora erros de leitura do cache */
  }
  return candidates
}

/**
 * Seleciona automaticamente o par de modelos ideal (passada principal + refinamento direcionado)
 * priorizando precisão em português brasileiro e compatibilidade real com CPU/RAM/cache do usuário.
 */
export function selectBestMusicWhisperModels(opts?: {
  preferredModel?: string | null
  cachedModels?: string[]
}): { primaryModel: string; refinementModel: string; cachedModels: string[] } {
  const cached = opts?.cachedModels ?? listCachedFasterWhisperModels()
  const preferred = (opts?.preferredModel ?? '').trim()
  if (preferred) {
    const refinement =
      preferred === 'turbo' || preferred === 'large-v3'
        ? preferred
        : cached.includes('turbo')
          ? 'turbo'
          : cached.includes('medium')
            ? 'medium'
            : preferred
    return { primaryModel: preferred, refinementModel: refinement, cachedModels: cached }
  }

  // Em máquinas com <= 6 cores e modelo 'small' + ('turbo' ou 'medium') em cache:
  // 'small' com isolamento vocal DSP entrega varredura inicial ágil (~35-45s) e
  // 'turbo' (ou 'medium') executa refinamento cirúrgico ou escalonamento completo quando o QC detectar lacunas!
  const cpuCores = os.cpus()?.length || 4
  const hasTurbo = cached.includes('turbo')
  const hasMedium = cached.includes('medium')
  const hasSmall = cached.includes('small')

  if (hasSmall && (hasTurbo || hasMedium) && cpuCores <= 6) {
    return {
      primaryModel: 'small',
      refinementModel: hasTurbo ? 'turbo' : 'medium',
      cachedModels: cached,
    }
  }
  if (hasTurbo) {
    return { primaryModel: 'turbo', refinementModel: 'turbo', cachedModels: cached }
  }
  if (hasMedium) {
    return { primaryModel: 'medium', refinementModel: 'medium', cachedModels: cached }
  }
  if (hasSmall) {
    return { primaryModel: 'small', refinementModel: 'medium', cachedModels: cached }
  }
  return { primaryModel: 'medium', refinementModel: 'medium', cachedModels: cached }
}

export function cuesFromSilence(
  duration: number,
  silence: Array<{ start: number; end: number }>,
): TranscriptCue[] {
  const cues: TranscriptCue[] = []
  let cursor = 0
  for (const gap of silence) {
    if (gap.start - cursor >= 0.8) {
      cues.push({ start: cursor, end: gap.start, text: '' })
    }
    cursor = Math.max(cursor, gap.end)
  }
  if (duration - cursor >= 0.8) cues.push({ start: cursor, end: duration, text: '' })
  return cues
}

const FASTER_WHISPER_SCRIPT = `
import json
import os
import re
import sys
import time
import wave

t_py_start = time.perf_counter()
config_path = sys.argv[1]
with open(config_path, "r", encoding="utf-8") as cfg_fh:
    cfg = json.load(cfg_fh)

audio_path = cfg["audioPath"]
json_path = cfg["jsonPath"]
model_name = cfg.get("model", "medium")
language = cfg.get("language") or None
if language in ("", "auto"):
    language = None
mode = cfg.get("mode", "music")
vocal_enhance = bool(cfg.get("vocalEnhance", mode == "music"))
start_sec = cfg.get("startSec")
end_sec = cfg.get("endSec")
vocab_hint = (cfg.get("vocabHint") or "").strip() or None
if vocab_hint:
    vocab_hint = re.sub(r"\\[[^\\]]+\\]", " ", vocab_hint)
    vocab_hint = " ".join(vocab_hint.split()).strip(" :;-–—") or None

import av
import numpy as np

_av_open = av.open

def _open_audio(*args, **kwargs):
    kwargs.pop("metadata_errors", None)
    return _av_open(*args, **kwargs)

av.open = _open_audio

from faster_whisper import WhisperModel

HALLUCINATION_RE = re.compile(
    r"(amara\\.org|legendas?\\s+pel[ao]|subtitles?\\s+by|thanks?\\s+for\\s+watching|"
    r"obrigad[oa]\\s+por\\s+assistir|inscreva[-\\s]?se|subscribe|www\\.|"
    r"transcri[cç][aã]o\\s+e\\s+pela\\s+comunidade|letra\\s+de\\s+m[uú]sica\\s+cantada)",
    re.IGNORECASE,
)

NON_LYRIC_EXACT = {
    "musica", "música", "music", "instrumental", "aplausos", "applause",
    "silencio", "silêncio", "silence", "risos", "laughter", "legenda",
    "subtitle", "subtitles",
}
PUNCT = " .,!?:;()[]{}*-" + chr(34) + chr(39) + chr(0x266A) + chr(0x266B)

def folded_token(token):
    return token.lower().strip(PUNCT)

def is_junk(text):
    raw = (text or "").strip()
    if not raw:
        return True
    if HALLUCINATION_RE.search(raw):
        return True
    folded = folded_token(raw)
    if not folded:
        return True
    if folded in NON_LYRIC_EXACT:
        return True
    if raw.startswith("[") and raw.endswith("]"):
        return True
    if raw.startswith("(") and raw.endswith(")") and folded in NON_LYRIC_EXACT:
        return True
    return False

def is_runaway_loop(words):
    if len(words) < 10:
        return False
    tokens = [folded_token(getattr(w, "word", "") or "") for w in words]
    tokens = [t for t in tokens if t]
    if len(tokens) < 10:
        return False
    unique = set(tokens)
    # Detecta loops patológicos do Whisper em finais instrumentais (ex.: "Oh Oh Oh..." x40)
    # sem descartar refrões reais cantados.
    if len(unique) <= 2 and len(tokens) >= 10:
        return True
    max_run = 1
    cur = 1
    for i in range(1, len(tokens)):
        if tokens[i] == tokens[i - 1]:
            cur += 1
            if cur > max_run:
                max_run = cur
        else:
            cur = 1
    return max_run >= 8

def keep_word(word):
    token = (getattr(word, "word", "") or "").strip()
    if not token:
        return False
    folded = folded_token(token)
    if not folded:
        return False
    if HALLUCINATION_RE.search(token):
        return False
    if folded in NON_LYRIC_EXACT:
        return False
    probability = getattr(word, "probability", None)
    if probability is not None and float(probability) < 0.015:
        return False
    return True

def clean_text(words):
    text = "".join((getattr(word, "word", "") or "") for word in words)
    return " ".join(text.split())

def ends_phrase(word):
    return (getattr(word, "word", "") or "").strip().endswith((",", ".", "?", "!", ";", ":"))

def decode_audio_stereo_16k(path_str):
    # Tenta decodificar WAV PCM diretamente (exato e sem perda) com fallback universal via PyAV (MP3/FLAC/M4A/OGG)
    try:
        with wave.open(path_str, "rb") as wf:
            sr = wf.getframerate()
            ch = wf.getnchannels()
            sw = wf.getsampwidth()
            raw = wf.readframes(wf.getnframes())
        if sw == 2:
            arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        elif sw == 4:
            arr = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
        else:
            raise ValueError("unsupported sample width")
        if ch >= 2:
            L = arr[0::ch]
            R = arr[1::ch]
        else:
            L = arr
            R = arr
        if sr != 16000:
            if sr % 16000 == 0:
                f = sr // 16000
                n = (len(L) // f) * f
                L = L[:n].reshape(-1, f).mean(axis=1)
                R = R[:n].reshape(-1, f).mean(axis=1)
            else:
                new_len = max(1, int(round(len(L) * 16000.0 / sr)))
                x_old = np.linspace(0.0, 1.0, len(L), dtype=np.float32)
                x_new = np.linspace(0.0, 1.0, new_len, dtype=np.float32)
                L = np.interp(x_new, x_old, L).astype(np.float32)
                R = np.interp(x_new, x_old, R).astype(np.float32)
        return L.astype(np.float32), R.astype(np.float32), ch
    except Exception:
        container = av.open(path_str)
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            raise RuntimeError("Nenhum stream de áudio encontrado.")
        resampler = av.audio.resampler.AudioResampler(format="fltp", layout="stereo", rate=16000)
        chunks_l = []
        chunks_r = []
        orig_ch = int(stream.channels or 2)
        for frame in container.decode(stream):
            for out_frame in resampler.resample(frame):
                nd = out_frame.to_ndarray()
                if nd.ndim == 2 and nd.shape[0] >= 2:
                    chunks_l.append(nd[0])
                    chunks_r.append(nd[1])
                else:
                    flat = nd.reshape(-1)
                    chunks_l.append(flat)
                    chunks_r.append(flat)
        container.close()
        if not chunks_l:
            return np.zeros(0, dtype=np.float32), np.zeros(0, dtype=np.float32), orig_ch
        return np.concatenate(chunks_l).astype(np.float32), np.concatenate(chunks_r).astype(np.float32), orig_ch

def build_vocal_enhanced_mono_16k(L, R, orig_ch):
    if len(L) < 1024:
        return (0.5 * (L + R)).astype(np.float32)
    n_fft = 1024
    hop = 256
    win = np.hanning(n_fft).astype(np.float32)
    pad = n_fft // 2
    Lp = np.pad(L, (pad, pad))
    Rp = np.pad(R, (pad, pad))
    n_frames = 1 + (len(Lp) - n_fft) // hop
    idx = np.arange(n_fft)[None, :] + (np.arange(n_frames) * hop)[:, None]
    FL = np.fft.rfft(Lp[idx] * win, axis=1)
    FR = np.fft.rfft(Rp[idx] * win, axis=1)
    M = 0.5 * (FL + FR)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / 16000.0)
    hp = np.clip((freqs - 90.0) / 80.0, 0.15, 1.0)
    lp = np.clip((7200.0 - freqs) / 1200.0, 0.25, 1.0)
    if orig_ch >= 2:
        S = 0.5 * (FL - FR)
        magM = np.abs(M) + 1e-8
        magS = np.abs(S) + 1e-8
        center_ratio = magM / (magM + magS)
        # Máscara suave de dominância central: atenua bateria/guitarras abertas em estéreo
        # preservando voz principal, vibratos, melismas e coro central/semi-central.
        mask = np.clip((center_ratio - 0.35) / 0.35, 0.18, 1.0)
        V = M * mask * hp[None, :] * lp[None, :]
    else:
        V = M * hp[None, :] * lp[None, :]
    frames_out = np.fft.irfft(V, n=n_fft, axis=1).astype(np.float32) * win
    out = np.zeros(len(Lp), dtype=np.float32)
    norm = np.zeros(len(Lp), dtype=np.float32)
    win2 = win * win
    for i in range(n_frames):
        s0 = i * hop
        out[s0:s0 + n_fft] += frames_out[i]
        norm[s0:s0 + n_fft] += win2
    vocal = (out / np.maximum(norm, 1e-6))[pad:pad + len(L)]
    peak = float(np.max(np.abs(vocal)) + 1e-6)
    return (vocal / peak * 0.92).astype(np.float32)

def trim_leading_stretched_particle(words_list):
    # Em música, o alinhador DTW do Whisper frequentemente estica artigos curtos iniciais ("A", "O", "E", "Na")
    # para trás sobre o compasso instrumental anterior (ex.: 1.4s para a letra "A").
    # Corrige de forma universal sem afetar palavras cantadas longas/melismáticas.
    out = []
    for idx, w in enumerate(words_list):
        start = float(w["start"])
        end = float(w["end"])
        tok = folded_token(w["word"])
        prev_end = float(out[-1]["end"]) if out else -999.0
        is_phrase_onset = (idx == 0) or (start - prev_end >= 0.75)
        if is_phrase_onset and len(tok) <= 3 and (end - start) > 0.65:
            start = max(start, end - 0.38)
        if end > start:
            out.append({
                "word": w["word"],
                "start": round(start, 3),
                "end": round(end, 3),
                "probability": w["probability"],
            })
    return out

def phrase_cues_from_words(words_list):
    cues = []
    group = []

    def flush():
        if not group:
            return
        text = " ".join(w["word"] for w in group).strip()
        start = float(group[0]["start"])
        end = float(group[-1]["end"])
        group.clear()
        if text and not is_junk(text) and end > start:
            cues.append({"start": round(start, 3), "end": round(end, 3), "text": text})

    for w in words_list:
        if group:
            gap = float(w["start"]) - float(group[-1]["end"])
            span = float(w["end"]) - float(group[0]["start"])
            if gap >= 0.55 or span >= 8.5:
                flush()
        group.append(w)
        if w["word"].endswith((",", ".", "?", "!", ";", ":")) and len(group) >= 3:
            flush()
    flush()
    return cues

t_decode0 = time.perf_counter()
decode_ms = 0
dsp_ms = 0
batch_windows = cfg.get("batchWindows")

def sanitize_hint(raw_hint):
    h = (raw_hint or "").strip() or None
    if h:
        h = re.sub(r"\\[[^\\]]+\\]", " ", h)
        h = " ".join(h.split()).strip(" :;-–—") or None
    return h

decoded_stereo = None
if isinstance(batch_windows, list) and len(batch_windows) > 0:
    decoded_stereo = decode_audio_stereo_16k(audio_path)
    decode_ms = int(round((time.perf_counter() - t_decode0) * 1000))
else:
    offset_sec = 0.0
    enh_used = "none"
    audio_input = audio_path
    use_slice = (start_sec is not None and float(start_sec) > 0.0) or (end_sec is not None and float(end_sec) > 0.0)
    if vocal_enhance or use_slice:
        L, R, orig_ch = decode_audio_stereo_16k(audio_path)
        decode_ms = int(round((time.perf_counter() - t_decode0) * 1000))
        total_samples = len(L)
        s_idx = 0
        e_idx = total_samples
        if start_sec is not None and float(start_sec) > 0.0:
            offset_sec = float(start_sec)
            s_idx = min(total_samples, max(0, int(round(offset_sec * 16000.0))))
        if end_sec is not None and float(end_sec) > 0.0:
            e_idx = min(total_samples, max(s_idx, int(round(float(end_sec) * 16000.0))))
        L_sub = L[s_idx:e_idx]
        R_sub = R[s_idx:e_idx]
        if vocal_enhance and len(L_sub) >= 1024:
            t_dsp0 = time.perf_counter()
            audio_input = build_vocal_enhanced_mono_16k(L_sub, R_sub, orig_ch)
            dsp_ms = int(round((time.perf_counter() - t_dsp0) * 1000))
            enh_used = "dsp_center_vocal"
        else:
            audio_input = (0.5 * (L_sub + R_sub)).astype(np.float32)

t_model0 = time.perf_counter()
threads = max(4, os.cpu_count() or 4)
device_used = "cpu"
model = None
try:
    import ctranslate2
    if ctranslate2.get_cuda_device_count() > 0:
        # Só usa CUDA se bibliotecas cuBLAS/cuDNN carregarem e o modelo couber na VRAM
        cand = WhisperModel(model_name, device="cuda", compute_type="int8")
        list(cand.transcribe(np.zeros(8000, dtype=np.float32), language=language, vad_filter=False)[0])
        model = cand
        device_used = "cuda"
except Exception:
    model = None
    device_used = "cpu"

if model is None:
    model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads)
model_load_ms = int(round((time.perf_counter() - t_model0) * 1000))

def run_single_transcribe(inp, off_sec, hint_text):
    kw = {
        "beam_size": 5,
        "best_of": 5,
        "patience": 1.0,
        "temperature": (0.0, 0.2, 0.4, 0.6, 0.8),
        "condition_on_previous_text": False if mode == "music" else True,
        "language": language,
        "word_timestamps": True,
        "no_speech_threshold": 0.95,
        "log_prob_threshold": -1.8 if mode == "music" else -1.0,
        "compression_ratio_threshold": 3.5 if mode == "music" else 2.4,
        "vad_filter": False,
    }
    if hint_text:
        kw["initial_prompt"] = hint_text
    segs, inf = model.transcribe(inp, **kw)
    words_out = []
    fb_cues = []
    for segment in segs:
        seg_text = " ".join((getattr(segment, "text", "") or "").split())
        if not seg_text or is_junk(seg_text):
            continue
        raw_words = [w for w in (getattr(segment, "words", None) or []) if keep_word(w)]
        if raw_words and is_runaway_loop(raw_words):
            continue
        if raw_words:
            for w in raw_words:
                ws = float(w.start) + off_sec
                we = float(w.end) + off_sec
                if we > ws:
                    words_out.append({
                        "word": (getattr(w, "word", "") or "").strip(),
                        "start": round(ws, 3),
                        "end": round(we, 3),
                        "probability": round(float(getattr(w, "probability", 0.75) or 0.75), 3),
                    })
        else:
            ss = float(segment.start) + off_sec
            se = float(segment.end) + off_sec
            if se > ss and (se - ss) <= 15.0:
                fb_cues.append({"start": round(ss, 3), "end": round(se, 3), "text": seg_text})
    words_out.sort(key=lambda x: (x["start"], x["end"]))
    words_out = trim_leading_stretched_particle(words_out)
    cues_out = phrase_cues_from_words(words_out) if words_out else fb_cues
    return cues_out, words_out, getattr(inf, "language", None)

t_trans0 = time.perf_counter()
if isinstance(batch_windows, list) and len(batch_windows) > 0 and decoded_stereo is not None:
    L, R, orig_ch = decoded_stereo
    total_samples = len(L)
    window_results = []
    detected_lang = language
    for win_spec in batch_windows:
        ws_sec = max(0.0, float(win_spec.get("startSec") or 0.0))
        we_sec = max(ws_sec, float(win_spec.get("endSec") or 0.0))
        s_i = min(total_samples, max(0, int(round(ws_sec * 16000.0))))
        e_i = min(total_samples, max(s_i, int(round(we_sec * 16000.0))))
        L_sub = L[s_i:e_i]
        R_sub = R[s_i:e_i]
        want_enh = bool(win_spec.get("vocalEnhance", False))
        if want_enh and len(L_sub) >= 1024:
            t_d0 = time.perf_counter()
            w_inp = build_vocal_enhanced_mono_16k(L_sub, R_sub, orig_ch)
            dsp_ms += int(round((time.perf_counter() - t_d0) * 1000))
            w_enh = "dsp_center_vocal"
        else:
            w_inp = (0.5 * (L_sub + R_sub)).astype(np.float32)
            w_enh = "none"
        w_cues, w_words, w_lang = run_single_transcribe(w_inp, ws_sec, sanitize_hint(win_spec.get("vocabHint")))
        if w_lang:
            detected_lang = w_lang
        window_results.append({
            "startSec": ws_sec,
            "endSec": we_sec,
            "vocalEnhancement": w_enh,
            "segments": w_cues,
            "words": w_words,
        })
    transcribe_ms = int(round((time.perf_counter() - t_trans0) * 1000))
    total_py_ms = int(round((time.perf_counter() - t_py_start) * 1000))
    payload = {
        "language": detected_lang,
        "model": model_name,
        "device": device_used,
        "batchResults": window_results,
        "timingsMs": {
            "decodeMs": decode_ms,
            "dspMs": dsp_ms,
            "modelLoadMs": model_load_ms,
            "transcribeMs": transcribe_ms,
            "totalPythonMs": total_py_ms,
        },
    }
    with open(json_path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False)
else:
    cues, all_words, det_lang = run_single_transcribe(audio_input, offset_sec, vocab_hint)
    transcribe_ms = int(round((time.perf_counter() - t_trans0) * 1000))
    total_py_ms = int(round((time.perf_counter() - t_py_start) * 1000))
    payload = {
        "language": det_lang,
        "model": model_name,
        "device": device_used,
        "vocalEnhancement": enh_used,
        "segments": cues,
        "words": all_words,
        "timingsMs": {
            "decodeMs": decode_ms,
            "dspMs": dsp_ms,
            "modelLoadMs": model_load_ms,
            "transcribeMs": transcribe_ms,
            "totalPythonMs": total_py_ms,
        },
    }
    with open(json_path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False)
`

async function findPython(): Promise<{ command: string; argsPrefix: string[] } | null> {
  const managed = await resolveManagedAudioPython()
  if (managed) return { command: managed.command, argsPrefix: managed.prefix }
  const py = await findOnPath(['py', 'py.exe'])
  if (py && !py.toLowerCase().includes('windowsapps')) return { command: py, argsPrefix: ['-3'] }
  const python = await findOnPath(['python', 'python.exe'])
  if (python && !python.toLowerCase().includes('windowsapps')) return { command: python, argsPrefix: [] }
  return null
}

function whisperTimeoutMs(modelName: string): number {
  if (modelName.startsWith('large') || modelName === 'turbo') return 90 * 60_000
  if (modelName.startsWith('medium')) return 60 * 60_000
  if (modelName.startsWith('small')) return 35 * 60_000
  return 20 * 60_000
}

async function transcribeWithFasterWhisper(
  audioPath: string,
  outputDir: string,
  language: string | null,
  modelName: string,
  options?: LocalAudioTranscribeOptions,
): Promise<{
  cues: TranscriptCue[]
  words: WhisperWordTimestamp[]
  language: string | null
  deviceUsed: 'cpu' | 'cuda' | null
  vocalEnhancementUsed: VocalEnhancementMode
  timingsMs?: LocalAudioTranscribeTimings | null
  detail: string | null
}> {
  const python = await findPython()
  if (!python) {
    return {
      cues: [],
      words: [],
      language: null,
      deviceUsed: null,
      vocalEnhancementUsed: 'none',
      detail: null,
    }
  }
  const prefix = (options?.outputFilePrefix || 'faster-whisper').replace(/[^a-zA-Z0-9_-]/g, '_')
  const scriptPath = path.join(outputDir, 'faster_whisper_transcribe.py')
  const configPath = path.join(outputDir, `${prefix}-config.json`)
  const jsonPath = path.join(outputDir, `${prefix}.json`)
  fs.writeFileSync(scriptPath, FASTER_WHISPER_SCRIPT.trimStart(), 'utf8')
  const mode = options?.mode ?? 'music'
  const vocalEnhance = options?.vocalEnhance ?? mode === 'music'
  const sanitizedVocabHint = options?.vocabHint
    ? options.vocabHint.replace(/\[[^\]]+\]/g, ' ').replace(/\s+/g, ' ').replace(/^[:\-–—\s]+/, '').trim() || null
    : null
  fs.writeFileSync(
    configPath,
    JSON.stringify(
      {
        audioPath,
        jsonPath,
        model: modelName,
        language: language || 'auto',
        mode,
        vocalEnhance,
        startSec: options?.startSec ?? null,
        endSec: options?.endSec ?? null,
        vocabHint: sanitizedVocabHint,
      },
      null,
      2,
    ),
    'utf8',
  )
  const windowTag =
    options?.startSec != null && options?.endSec != null
      ? ` [${options.startSec.toFixed(1)}s-${options.endSec.toFixed(1)}s]`
      : ''
  const result = await runCommand(
    python.command,
    [...python.argsPrefix, scriptPath, configPath],
    whisperTimeoutMs(modelName),
    { label: `Faster Whisper (${modelName})${windowTag}`, trackInMonitor: true },
  )
  if (fs.existsSync(jsonPath)) {
    const parsed = parseWhisperTranscript(fs.readFileSync(jsonPath, 'utf8'))
      if (parsed.cues.length > 0 || parsed.words.length > 0) {
      return {
        cues: parsed.cues,
        words: parsed.words,
        language: parsed.language,
        deviceUsed: parsed.deviceUsed ?? 'cpu',
        vocalEnhancementUsed: parsed.vocalEnhancementUsed ?? (vocalEnhance ? 'dsp_center_vocal' : 'none'),
        timingsMs: parsed.timingsMs ?? null,
        detail: null,
      }
    }
  }
  const stderr = `${result.stderr}\n${result.stdout}`.trim()
  if (/No module named ['"]?faster_whisper|ModuleNotFoundError/i.test(stderr)) {
    return {
      cues: [],
      words: [],
      language: null,
      deviceUsed: null,
      vocalEnhancementUsed: 'none',
      detail:
        'O motor de áudio local (Whisper) ainda não foi preparado. Clique em "Preparar motor de áudio (1 clique)" na tela inicial ou em Configurações → Diagnóstico.',
    }
  }
  if (stderr) {
    const tail = stderr
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(-3)
      .join(' ')
    return {
      cues: [],
      words: [],
      language: null,
      deviceUsed: null,
      vocalEnhancementUsed: 'none',
      detail: `Não foi possível gerar a legenda. ${tail}`,
    }
  }
  return {
    cues: [],
    words: [],
    language: null,
    deviceUsed: null,
    vocalEnhancementUsed: 'none',
    detail: null,
  }
}

export async function transcribeLocalAudio(
  audioPath: string,
  outputDir: string,
  options?: LocalAudioTranscribeOptions,
): Promise<LocalAudioTranscribeResult> {
  fs.mkdirSync(outputDir, { recursive: true })
  const modelName = (options?.model || 'medium').trim() || 'medium'
  const faster = await transcribeWithFasterWhisper(
    audioPath,
    outputDir,
    options?.language ?? null,
    modelName,
    options,
  )
  if (faster.cues.length > 0 || faster.words.length > 0) {
    return {
      cues: faster.cues,
      words: faster.words,
      source: 'whisper',
      language: faster.language,
      modelUsed: modelName,
      deviceUsed: faster.deviceUsed,
      vocalEnhancementUsed: faster.vocalEnhancementUsed,
      timingsMs: faster.timingsMs ?? null,
      detail: null,
    }
  }
  // Para janelas direcionadas (`startSec`/`endSec`), não acionar CLI legado de faixa inteira
  if (options?.startSec != null || options?.endSec != null) {
    return {
      cues: [],
      words: [],
      source: 'whisper',
      language: faster.language,
      modelUsed: modelName,
      deviceUsed: faster.deviceUsed,
      vocalEnhancementUsed: faster.vocalEnhancementUsed,
      detail: faster.detail,
    }
  }
  const whisper = await findOnPath(['whisper', 'whisper.exe'])
  if (whisper) {
    const result = await runCommand(
      whisper,
      [audioPath, '--output_format', 'json', '--output_dir', outputDir, '--fp16', 'False'],
      12 * 60_000,
    )
    const jsonPath = path.join(outputDir, `${path.basename(audioPath, path.extname(audioPath))}.json`)
    if (fs.existsSync(jsonPath)) {
      const parsed = parseWhisperTranscript(fs.readFileSync(jsonPath, 'utf8'))
      if (parsed.cues.length > 0) {
        return { cues: parsed.cues, words: parsed.words, source: 'whisper', language: parsed.language, modelUsed: 'whisper-cli' }
      }
    }
    const fromStdout = parseWhisperTranscript(result.stdout)
    if (fromStdout.cues.length > 0) {
      return { cues: fromStdout.cues, words: fromStdout.words, source: 'whisper', language: fromStdout.language, modelUsed: 'whisper-cli' }
    }
  }

  const whisperCli = await findOnPath(['whisper-cli', 'whisper-cli.exe', 'main', 'whisper.cpp'])
  if (whisperCli) {
    const jsonOut = path.join(outputDir, 'whisper-cli.json')
    await runCommand(whisperCli, ['-f', audioPath, '-l', 'auto', '-oj', '-of', jsonOut.replace(/\.json$/, '')], 12 * 60_000)
    const candidate = fs.existsSync(`${jsonOut}`) ? jsonOut : `${jsonOut}.json`
    if (fs.existsSync(candidate)) {
      const parsed = parseWhisperTranscript(fs.readFileSync(candidate, 'utf8'))
      if (parsed.cues.length > 0) {
        return { cues: parsed.cues, words: parsed.words, source: 'whisper', language: parsed.language, modelUsed: 'whisper.cpp' }
      }
    }
  }

  return { cues: [], words: [], source: 'none', language: null, detail: faster.detail }
}

/**
 * Transcreve múltiplas janelas cirúrgicas em UM ÚNICO processo Python, carregando o modelo
 * Faster-Whisper uma única vez na RAM em vez de recarregar o modelo a cada janela.
 */
export async function transcribeLocalAudioBatchWindows(
  audioPath: string,
  outputDir: string,
  windows: WhisperBatchWindowSpec[],
  options?: {
    language?: string | null
    model?: string | null
    mode?: 'music' | 'speech'
    outputFilePrefix?: string | null
  },
): Promise<{
  results: Array<{
    startSec: number
    endSec: number
    cues: TranscriptCue[]
    words: WhisperWordTimestamp[]
    vocalEnhancementUsed: VocalEnhancementMode
  }>
  language: string | null
  modelUsed: string
  deviceUsed: 'cpu' | 'cuda' | null
  timingsMs: LocalAudioTranscribeTimings | null
}> {
  fs.mkdirSync(outputDir, { recursive: true })
  const modelName = (options?.model || 'medium').trim() || 'medium'
  const python = await findPython()
  if (!python || windows.length === 0) {
    return { results: [], language: null, modelUsed: modelName, deviceUsed: null, timingsMs: null }
  }
  const prefix = (options?.outputFilePrefix || 'faster-whisper-batch').replace(/[^a-zA-Z0-9_-]/g, '_')
  const scriptPath = path.join(outputDir, 'faster_whisper_transcribe.py')
  const configPath = path.join(outputDir, `${prefix}-config.json`)
  const jsonPath = path.join(outputDir, `${prefix}.json`)
  fs.writeFileSync(scriptPath, FASTER_WHISPER_SCRIPT.trimStart(), 'utf8')
  fs.writeFileSync(
    configPath,
    JSON.stringify(
      {
        audioPath,
        jsonPath,
        model: modelName,
        language: options?.language || 'auto',
        mode: options?.mode ?? 'music',
        batchWindows: windows.map((w) => ({
          startSec: w.startSec,
          endSec: w.endSec,
          vocalEnhance: Boolean(w.vocalEnhance),
          vocabHint: w.vocabHint ?? null,
        })),
      },
      null,
      2,
    ),
    'utf8',
  )
  await runCommand(
    python.command,
    [...python.argsPrefix, scriptPath, configPath],
    whisperTimeoutMs(modelName),
    { label: `Faster Whisper (${modelName}) · lote ${windows.length} janela(s)`, trackInMonitor: true },
  )
  if (!fs.existsSync(jsonPath)) {
    return { results: [], language: null, modelUsed: modelName, deviceUsed: null, timingsMs: null }
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as {
      language?: string | null
      device?: 'cpu' | 'cuda' | null
      timingsMs?: LocalAudioTranscribeTimings | null
      batchResults?: Array<{
        startSec: number
        endSec: number
        vocalEnhancement?: VocalEnhancementMode
        segments?: unknown
        words?: unknown
      }>
    }
    return {
      results: (parsed.batchResults ?? []).map((item) => ({
        startSec: Number(item.startSec) || 0,
        endSec: Number(item.endSec) || 0,
        cues: asCues(item.segments),
        words: asWords(item.words),
        vocalEnhancementUsed:
          item.vocalEnhancement === 'dsp_center_vocal' || item.vocalEnhancement === 'demucs'
            ? item.vocalEnhancement
            : 'none',
      })),
      language: extractWhisperLanguage(parsed as Record<string, unknown>),
      modelUsed: modelName,
      deviceUsed: parsed.device === 'cuda' || parsed.device === 'cpu' ? parsed.device : 'cpu',
      timingsMs: parsed.timingsMs ?? null,
    }
  } catch {
    return { results: [], language: null, modelUsed: modelName, deviceUsed: null, timingsMs: null }
  }
}
