import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  VOICE_MAX_BYTES,
  VOICE_NO_SPEECH_MESSAGE,
  extFromVoiceMimeType,
  selectFastVoiceWhisperModel,
  type VoiceInputStatus,
  type VoiceTranscribeRequest,
  type VoiceTranscribeResult,
} from '../../../shared/voice/voiceInput'
import { getUserDataPath } from '../../paths'
import { logger } from '../logging/logger'
import { silentProcessManager, type ManagedProcessHandle } from '../process/SilentProcessManager'
import { buildPythonRuntimeEnv, resolveManagedAudioPython } from '../runtime/pythonDiscovery'
import { listCachedFasterWhisperModels, transcribeLocalAudio } from '../shorts/transcribeLocal'
import { resolveFfmpegPath } from './ffmpeg'

const ALLOWED_VOICE_EXTS = new Set(['.webm', '.ogg', '.wav', '.m4a', '.mp3'])
const WORKER_IDLE_TIMEOUT_MS = 10 * 60_000
const WORKER_READY_TIMEOUT_MS = 90_000
const WORKER_REQUEST_TIMEOUT_MS = 90_000
const DEFAULT_VOICE_PROMPT =
  'Atlas Studio, LipSync, B-roll, Flow, ComfyUI, RunPod, StageSheet, Timeline, Preview, Prompt, Codex, Claude, Antigravity.'

const VOICE_WORKER_PYTHON_SCRIPT = `
import json
import os
import re
import sys
import wave

import numpy as np

try:
    import av
    _av_open = av.open
    def _atlas_open_audio(*args, **kwargs):
        kwargs.pop("metadata_errors", None)
        return _av_open(*args, **kwargs)
    av.open = _atlas_open_audio
except Exception:
    pass

config_path = sys.argv[1]
with open(config_path, "r", encoding="utf-8") as fh:
    cfg = json.load(fh)

model_name = cfg.get("model", "small")
threads = max(4, os.cpu_count() or 4)

from faster_whisper import WhisperModel

HALLUCINATION_RE = re.compile(
    r"(amara\\.org|legendas?\\s+pel[ao]|subtitles?\\s+by|thanks?\\s+for\\s+watching|"
    r"obrigad[oa]\\s+por\\s+assistir|inscreva[-\\s]?se|subscribe|www\\.|"
    r"transcri[cç][aã]o\\s+e\\s+pela\\s+comunidade|tchau\\s+tchau\\s+tchau)",
    re.IGNORECASE,
)

NON_SPEECH_EXACT = {
    "musica", "música", "music", "instrumental", "aplausos", "applause",
    "silencio", "silêncio", "silence", "risos", "laughter", "legenda",
    "subtitle", "subtitles", "obrigado", "obrigada",
}

def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\\n")
    sys.stdout.flush()

def load_wav_16k_mono(wav_path):
    try:
        with wave.open(wav_path, "rb") as wf:
            sr = wf.getframerate()
            ch = wf.getnchannels()
            sw = wf.getsampwidth()
            raw = wf.readframes(wf.getnframes())
        if sr == 16000 and ch == 1 and sw == 2:
            return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    except Exception:
        pass
    return wav_path

def load_whisper(device_name, extra_kw):
    try:
        return WhisperModel(model_name, device=device_name, compute_type="int8", local_files_only=True, **extra_kw)
    except Exception:
        return WhisperModel(model_name, device=device_name, compute_type="int8", **extra_kw)

device_used = "cpu"
model = None
try:
    import ctranslate2
    if ctranslate2.get_cuda_device_count() > 0:
        cand = load_whisper("cuda", {})
        list(cand.transcribe(np.zeros(8000, dtype=np.float32), language="pt", vad_filter=False)[0])
        model = cand
        device_used = "cuda"
except Exception:
    model = None
    device_used = "cpu"

if model is None:
    model = load_whisper("cpu", {"cpu_threads": threads})

use_vad = True
emit({"event": "ready", "model": model_name, "device": device_used})

for raw_line in sys.stdin:
    line = raw_line.strip()
    if not line:
        continue
    req_id = None
    try:
        req = json.loads(line)
        req_id = req.get("id")
        if req.get("cmd") == "shutdown":
            emit({"id": req_id, "ok": True, "shutdown": True})
            break
        wav_path = req["wavPath"]
        audio_input = load_wav_16k_mono(wav_path)
        lang = req.get("language") or None
        if lang in ("", "auto"):
            lang = None
        initial_prompt = (req.get("initialPrompt") or "").strip() or None

        def run_once(enable_vad):
            kw = {
                "beam_size": 2,
                "best_of": 1,
                "temperature": (0.0, 0.2),
                "condition_on_previous_text": True,
                "language": lang,
                "word_timestamps": False,
                "no_speech_threshold": 0.72,
                "log_prob_threshold": -1.2,
                "compression_ratio_threshold": 2.4,
                "vad_filter": enable_vad,
            }
            if enable_vad:
                kw["vad_parameters"] = {"min_silence_duration_ms": 450}
            if initial_prompt:
                kw["initial_prompt"] = initial_prompt
            segs, info = model.transcribe(audio_input, **kw)
            pieces = []
            for seg in segs:
                t = " ".join((getattr(seg, "text", "") or "").split()).strip()
                if not t:
                    continue
                if HALLUCINATION_RE.search(t):
                    continue
                folded = t.lower().strip(" .,!?:;()[]{}")
                if not folded:
                    continue
                if folded in NON_SPEECH_EXACT and len(pieces) == 0 and getattr(seg, "no_speech_prob", 0.0) > 0.45:
                    continue
                pieces.append(t)
            return " ".join(pieces).strip(), getattr(info, "language", None)

        try:
            text, detected_lang = run_once(use_vad)
        except Exception as vad_err:
            if use_vad:
                use_vad = False
                text, detected_lang = run_once(False)
            else:
                raise vad_err

        emit({
            "id": req_id,
            "ok": True,
            "text": text,
            "language": detected_lang,
            "model": model_name,
            "device": device_used,
        })
    except Exception as exc:
        emit({
            "id": req_id,
            "ok": False,
            "error": str(exc),
        })
`

export function getVoiceNotesDir(): string {
  return path.join(getUserDataPath(), 'voice-notes')
}

export function isVoiceNotePath(filePath: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false
  const trimmed = filePath.trim()
  if (!trimmed) return false
  try {
    const root = path.resolve(getVoiceNotesDir())
    const resolved = path.resolve(trimmed)
    const ext = path.extname(resolved).toLowerCase()
    if (!ALLOWED_VOICE_EXTS.has(ext)) return false
    const rootPrefix = root.toLowerCase() + path.sep
    if (!resolved.toLowerCase().startsWith(rootPrefix)) return false
    if (fs.existsSync(resolved) && fs.existsSync(root)) {
      const realRoot = fs.realpathSync(root)
      const realFile = fs.realpathSync(resolved)
      const rel = path.relative(realRoot, realFile)
      if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) {
        return false
      }
    }
    return true
  } catch {
    return false
  }
}

export function deleteVoiceClip(filePath: string): boolean {
  if (!isVoiceNotePath(filePath)) return false
  try {
    if (!fs.existsSync(filePath)) return false
    fs.unlinkSync(filePath)
    return true
  } catch {
    return false
  }
}

interface WorkerPending {
  id: string
  resolve: (value: { text: string; language: string | null; modelUsed: string; deviceUsed: 'cpu' | 'cuda' }) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

class PersistentFasterWhisperWorker {
  private handle: ManagedProcessHandle | null = null
  private modelName: string | null = null
  private deviceUsed: 'cpu' | 'cuda' = 'cpu'
  private readyPromise: Promise<void> | null = null
  private stdoutBuffer = ''
  private stderrTail = ''
  private pending = new Map<string, WorkerPending>()
  private queue: Promise<unknown> = Promise.resolve()
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private workDir: string | null = null

  private clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleShutdown() {
    this.clearIdleTimer()
    this.idleTimer = setTimeout(() => {
      if (this.pending.size === 0) {
        this.shutdown('Idle timeout')
      }
    }, WORKER_IDLE_TIMEOUT_MS)
  }

  private rejectAllPending(reason: string) {
    for (const item of this.pending.values()) {
      clearTimeout(item.timer)
      item.reject(new Error(reason))
    }
    this.pending.clear()
  }

  shutdown(reason = 'Encerrando worker de transcrição de voz.') {
    this.clearIdleTimer()
    const current = this.handle
    this.handle = null
    this.readyPromise = null
    this.modelName = null
    this.stdoutBuffer = ''
    if (current) {
      try {
        current.child.stdin?.write(`${JSON.stringify({ id: 'shutdown', cmd: 'shutdown' })}\n`)
        current.child.stdin?.end()
      } catch {
        /* ignora pipe fechado */
      }
      try {
        current.cancel(reason)
      } catch {
        /* processo já encerrado */
      }
    }
    this.rejectAllPending(reason)
    if (this.workDir) {
      try {
        fs.rmSync(this.workDir, { recursive: true, force: true })
      } catch {
        /* melhor esforço */
      }
      this.workDir = null
    }
  }

  private async ensureStarted(modelName: string): Promise<void> {
    if (this.handle && this.readyPromise && this.modelName === modelName) {
      return this.readyPromise
    }
    if (this.handle && this.modelName !== modelName) {
      this.shutdown('Trocando modelo de voz.')
    }

    const python = await resolveManagedAudioPython()
    if (!python) {
      throw new Error('PYTHON_NOT_FOUND')
    }

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-voice-worker-'))
    this.workDir = workDir
    const scriptPath = path.join(workDir, 'voice_transcribe_worker.py')
    const configPath = path.join(workDir, 'worker-config.json')
    fs.writeFileSync(scriptPath, VOICE_WORKER_PYTHON_SCRIPT.trimStart(), 'utf8')
    fs.writeFileSync(configPath, JSON.stringify({ model: modelName }), 'utf8')

    this.stderrTail = ''
    this.stdoutBuffer = ''
    this.modelName = modelName

    const handle = silentProcessManager.spawnManaged({
      command: python.command,
      args: [...python.prefix, '-u', scriptPath, configPath],
      env: buildPythonRuntimeEnv(),
      // Os pedidos chegam por stdin; o padrão do gerenciador é stdin fechado.
      stdio: ['pipe', 'pipe', 'pipe'],
      category: 'whisper',
      label: `Whisper Voz (${modelName})`,
      agentOrService: 'Transcrição de Voz',
      stageLabel: 'Carregando modelo local de voz...',
      trackInMonitor: false,
    })
    this.handle = handle

    this.readyPromise = new Promise<void>((resolveReady, rejectReady) => {
      let settled = false
      const readyTimer = setTimeout(() => {
        if (settled) return
        settled = true
        this.shutdown('Timeout ao carregar motor local de voz.')
        rejectReady(new Error('Tempo esgotado ao carregar o motor local de voz.'))
      }, WORKER_READY_TIMEOUT_MS)

      const finishReady = (err?: Error) => {
        if (settled) return
        settled = true
        clearTimeout(readyTimer)
        if (err) rejectReady(err)
        else resolveReady()
      }

      handle.child.stderr?.on('data', (chunk: Buffer) => {
        const next = this.stderrTail + chunk.toString('utf8')
        this.stderrTail = next.length > 8192 ? next.slice(-8192) : next
      })

      handle.child.stdout?.on('data', (chunk: Buffer) => {
        this.stdoutBuffer += chunk.toString('utf8')
        let newlineIdx = this.stdoutBuffer.indexOf('\n')
        while (newlineIdx >= 0) {
          const line = this.stdoutBuffer.slice(0, newlineIdx).trim()
          this.stdoutBuffer = this.stdoutBuffer.slice(newlineIdx + 1)
          newlineIdx = this.stdoutBuffer.indexOf('\n')
          if (!line) continue
          let parsed: Record<string, unknown> | null = null
          try {
            parsed = JSON.parse(line) as Record<string, unknown>
          } catch {
            continue
          }
          if (parsed.event === 'ready') {
            this.deviceUsed = parsed.device === 'cuda' ? 'cuda' : 'cpu'
            finishReady()
            continue
          }
          const reqId = typeof parsed.id === 'string' ? parsed.id : null
          if (!reqId) continue
          const entry = this.pending.get(reqId)
          if (!entry) continue
          this.pending.delete(reqId)
          clearTimeout(entry.timer)
          if (parsed.ok === true) {
            entry.resolve({
              text: String(parsed.text ?? '').trim(),
              language: typeof parsed.language === 'string' ? parsed.language : null,
              modelUsed: typeof parsed.model === 'string' ? parsed.model : modelName,
              deviceUsed: parsed.device === 'cuda' ? 'cuda' : this.deviceUsed,
            })
          } else {
            entry.reject(new Error(String(parsed.error || 'Falha na transcrição local de voz.')))
          }
        }
      })

      handle.child.on('error', (err) => {
        const msg = err instanceof Error ? err.message : String(err)
        finishReady(new Error(msg))
        this.shutdown(`Worker de voz falhou: ${msg}`)
      })

      handle.child.on('close', (code) => {
        const tail = this.stderrTail.trim()
        const isMissingModule = /No module named ['"]?faster_whisper|ModuleNotFoundError/i.test(tail)
        const errMsg = isMissingModule
          ? 'FASTER_WHISPER_MISSING'
          : tail
            ? `Motor local de voz encerrado (${code ?? 'sinal'}): ${tail.split(/\r?\n/).slice(-3).join(' ')}`
            : `Motor local de voz encerrado (${code ?? 'sinal'}).`
        finishReady(new Error(errMsg))
        if (this.handle === handle) {
          this.handle = null
          this.readyPromise = null
          this.modelName = null
          this.rejectAllPending(errMsg)
        }
      })
    })

    return this.readyPromise
  }

  /** Carrega o modelo antes da primeira fala. Falhas aparecem depois, na própria transcrição. */
  warmUp(modelName: string): void {
    const run = () => {
      this.clearIdleTimer()
      return this.ensureStarted(modelName)
    }
    this.queue = this.queue.then(run, run).then(
      () => this.scheduleIdleShutdown(),
      () => this.scheduleIdleShutdown(),
    )
  }

  transcribe(input: {
    wavPath: string
    modelName: string
    language: string | null
    initialPrompt: string
  }): Promise<{ text: string; language: string | null; modelUsed: string; deviceUsed: 'cpu' | 'cuda' }> {
    const run = async () => {
      this.clearIdleTimer()
      await this.ensureStarted(input.modelName)
      const handle = this.handle
      if (!handle || !handle.child.stdin || handle.child.stdin.destroyed) {
        throw new Error('Motor local de voz indisponível.')
      }
      const id = randomUUID()
      const payload = JSON.stringify({
        id,
        wavPath: input.wavPath,
        language: input.language ?? 'pt',
        initialPrompt: input.initialPrompt,
      })

      return await new Promise<{
        text: string
        language: string | null
        modelUsed: string
        deviceUsed: 'cpu' | 'cuda'
      }>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id)
          this.shutdown('Timeout ao transcrever áudio.')
          reject(new Error('Tempo esgotado ao transcrever este áudio.'))
        }, WORKER_REQUEST_TIMEOUT_MS)

        this.pending.set(id, { id, resolve, reject, timer })
        try {
          handle.child.stdin!.write(`${payload}\n`)
        } catch (err) {
          clearTimeout(timer)
          this.pending.delete(id)
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      })
    }

    const chained = this.queue.then(run, run)
    this.queue = chained.then(
      () => {
        this.scheduleIdleShutdown()
      },
      () => {
        this.scheduleIdleShutdown()
      },
    )
    return chained
  }
}

const persistentWorker = new PersistentFasterWhisperWorker()

export function killActiveVoiceTranscriptionWorkers(): void {
  persistentWorker.shutdown('Encerrando Atlas Studio.')
}

function normalizeAudioBytes(raw: Uint8Array | ArrayBuffer | Buffer): Buffer {
  if (Buffer.isBuffer(raw)) return raw
  if (raw instanceof Uint8Array) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  if (raw instanceof ArrayBuffer) return Buffer.from(raw)
  throw new Error('Formato de áudio inválido.')
}

async function convertTo16kMonoWav(inputPath: string, outputWavPath: string): Promise<number> {
  const ffmpegPath = resolveFfmpegPath()
  const res = await silentProcessManager.runManaged({
    command: ffmpegPath,
    args: ['-y', '-i', inputPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', outputWavPath],
    timeoutMs: 30_000,
    category: 'ffmpeg',
    label: 'Preparar áudio de voz (16 kHz)',
    agentOrService: 'FFmpeg',
    stageLabel: 'Convertendo áudio gravado...',
    trackInMonitor: false,
  })
  if (res.code !== 0 || !fs.existsSync(outputWavPath)) {
    const tail = `${res.stderr}\n${res.stdout}`.trim().split(/\r?\n/).slice(-3).join(' ')
    throw new Error(`Não foi possível decodificar o áudio gravado. ${tail}`.trim())
  }
  const stat = fs.statSync(outputWavPath)
  const pcmBytes = Math.max(0, stat.size - 44)
  // 16000 amostras/s * 2 bytes/amostra (16-bit mono)
  return Math.round((pcmBytes / 32000) * 100) / 100
}

export async function getVoiceInputStatus(): Promise<VoiceInputStatus> {
  const cachedModels = listCachedFasterWhisperModels()
  const recommendedModel = selectFastVoiceWhisperModel(cachedModels)
  const python = await resolveManagedAudioPython()
  if (!python) {
    return {
      ready: false,
      pythonAvailable: false,
      fasterWhisperAvailable: false,
      cachedModels,
      recommendedModel,
      detail:
        'Motor de áudio local não preparado. Vá em Configurações → Diagnóstico e clique em "Preparar motor de áudio (1 clique)".',
    }
  }
  const probe = await silentProcessManager.runManaged({
    command: python.command,
    args: [...python.prefix, '-c', 'import importlib.util; print("1" if importlib.util.find_spec("faster_whisper") else "0")'],
    env: buildPythonRuntimeEnv(),
    timeoutMs: 8_000,
    category: 'python',
    label: 'Verificar motor de voz',
    trackInMonitor: false,
  })
  const fasterWhisperAvailable = probe.code === 0 && probe.stdout.trim() === '1'
  // Só a conversa por voz consulta o status, ao abrir. Sem modelo em cache, não baixa nada aqui.
  if (fasterWhisperAvailable && cachedModels.includes(recommendedModel)) {
    persistentWorker.warmUp(recommendedModel)
  }
  return {
    ready: fasterWhisperAvailable,
    pythonAvailable: true,
    fasterWhisperAvailable,
    cachedModels,
    recommendedModel,
    detail: fasterWhisperAvailable
      ? null
      : 'Faster Whisper ainda não está instalado. Vá em Configurações → Diagnóstico e clique em "Preparar motor de áudio (1 clique)".',
  }
}

export async function transcribeVoiceInput(request: VoiceTranscribeRequest): Promise<VoiceTranscribeResult> {
  const startedAt = Date.now()
  const buffer = normalizeAudioBytes(request.audioBytes)
  if (buffer.byteLength < 100) {
    throw new Error('Áudio muito curto ou vazio. Fale por pelo menos 1 segundo.')
  }
  if (buffer.byteLength > VOICE_MAX_BYTES) {
    throw new Error('Áudio excede o limite máximo de 25 MB.')
  }

  const persistAudio = request.persistAudio !== false
  const ext = extFromVoiceMimeType(request.mimeType)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const fileName = `voice-${stamp}-${randomUUID().slice(0, 8)}${ext}`

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-voice-req-'))
  let persistedPath: string | null = null
  let rawPath: string
  if (persistAudio) {
    const voiceDir = getVoiceNotesDir()
    fs.mkdirSync(voiceDir, { recursive: true })
    persistedPath = path.join(voiceDir, fileName)
    rawPath = persistedPath
  } else {
    rawPath = path.join(tempDir, fileName)
  }

  const wavPath = path.join(tempDir, 'speech-16k.wav')
  let succeeded = false

  try {
    fs.writeFileSync(rawPath, buffer)
    const measuredDurationSec = await convertTo16kMonoWav(rawPath, wavPath)
    const durationSec =
      measuredDurationSec > 0
        ? measuredDurationSec
        : typeof request.durationSec === 'number' && Number.isFinite(request.durationSec) && request.durationSec > 0
          ? Math.round(request.durationSec * 100) / 100
          : 0

    if (durationSec > 0 && durationSec < 0.25) {
      throw new Error('Áudio muito curto. Segure ou fale por pelo menos 1 segundo.')
    }

    const cachedModels = listCachedFasterWhisperModels()
    const modelName = selectFastVoiceWhisperModel(cachedModels)
    const requestedLang = request.language?.trim() || 'pt'

    let text = ''
    let language: string | null = null
    let modelUsed: string | null = modelName
    let deviceUsed: 'cpu' | 'cuda' | null = null

    try {
      const workerResult = await persistentWorker.transcribe({
        wavPath,
        modelName,
        language: requestedLang,
        initialPrompt: DEFAULT_VOICE_PROMPT,
      })
      text = workerResult.text
      language = workerResult.language
      modelUsed = workerResult.modelUsed
      deviceUsed = workerResult.deviceUsed
    } catch (workerErr) {
      const msg = workerErr instanceof Error ? workerErr.message : String(workerErr)
      logger.warn('voice.worker_fallback', { reason: msg, modelName })
      const fallback = await transcribeLocalAudio(wavPath, tempDir, {
        language: requestedLang === 'auto' ? null : requestedLang,
        model: modelName,
        mode: 'speech',
        vocalEnhance: false,
        vocabHint: DEFAULT_VOICE_PROMPT,
        outputFilePrefix: 'voice-fallback',
      })
      if (fallback.source === 'none') {
        throw new Error(
          fallback.detail ||
            'O motor local de transcrição (Whisper) ainda não foi preparado. Clique em "Preparar motor de áudio (1 clique)" na tela inicial ou em Configurações → Diagnóstico.',
        )
      }
      text = fallback.cues.map((cue) => cue.text.trim()).filter(Boolean).join(' ').trim()
      language = fallback.language
      modelUsed = fallback.modelUsed ?? modelName
      deviceUsed = fallback.deviceUsed ?? null
    }

    if (!text) {
      throw new Error(VOICE_NO_SPEECH_MESSAGE)
    }

    succeeded = true
    const elapsedMs = Date.now() - startedAt
    logger.info('voice.transcribe.ok', {
      durationSec,
      elapsedMs,
      chars: text.length,
      modelUsed,
      deviceUsed,
      language,
    })

    return {
      text,
      language,
      durationSec,
      audioPath: persistedPath,
      mimeType: request.mimeType ?? (ext === '.webm' ? 'audio/webm' : null),
      modelUsed,
      deviceUsed,
      elapsedMs,
    }
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true })
    } catch {
      /* melhor esforço */
    }
    if (!succeeded && persistedPath) {
      try {
        if (fs.existsSync(persistedPath)) fs.unlinkSync(persistedPath)
      } catch {
        /* melhor esforço */
      }
    }
  }
}
