import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  MusicEnvironmentDiagnostics,
  StemSeparationMode,
} from '../../../shared/musicIntelligence/types'
import { getUserDataPath } from '../../paths'
import { logger } from '../logging/logger'
import { resolveFfmpegPath } from '../audio/ffmpeg'
import { decodeWavPcmStereoAndMono } from './AudioIngestionService'
import type { AntigravityService } from '../antigravity/AntigravityService'
import { silentProcessManager } from '../process/SilentProcessManager'

/**
 * Serviço de Separação de Fontes e Diagnóstico de Ambiente Windows (Seções 7, 26 e 27).
 *
 * - Inspeciona de forma isolada Python, pacotes instalados (faster-whisper, demucs, onnxruntime),
 *   FFmpeg, GPU/CUDA e Antigravity sem exigir comandos manuais nem baixar modelos de vários GB silenciosamente.
 * - Quando Demucs está disponível localmente, separa `vocals` e `no_vocals` em cache por `audioHash`
 *   com suporte a cancelamento seguro (`AbortSignal`).
 * - Quando não disponível, retorna honestamente modo `stereo_spectral_dsp` ou `mono_spectral_dsp`
 *   (nunca finge separação neural quando não executada).
 */

export interface SeparatedStemsResult {
  mode: StemSeparationMode
  vocalStem: Float32Array | null
  accompanimentStem: Float32Array | null
  cacheHit: boolean
  detail: string
}

async function runQuickCommand(
  cmd: string,
  args: string[],
  timeoutMs = 10_000,
  signal?: AbortSignal,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const isDemucs = args.some((a) => /demucs/i.test(a))
  const res = await silentProcessManager.runManaged({
    command: cmd,
    args,
    timeoutMs,
    signal,
    category: isDemucs ? 'python' : /ffmpeg/i.test(cmd) ? 'ffmpeg' : 'python',
    label: isDemucs ? 'Python · Separação Demucs' : `Diagnóstico Ambiente (${path.basename(cmd)})`,
    agentOrService: isDemucs ? 'Python / Demucs' : 'Diagnóstico Local',
    trackInMonitor: isDemucs,
    maxCaptureChars: 64_000,
  })
  return { code: res.code, stdout: res.stdout, stderr: res.stderr }
}

async function resolvePythonExecutable(): Promise<{ command: string; prefix: string[]; path: string } | null> {
  // 1) Verifica ambiente virtual isolado do Atlas (pasta atual primeiro; depois irmã Oficial/Dev caso já instalada na máquina)
  const userData = getUserDataPath()
  const appDataRoot = path.dirname(userData)
  const venvDirs = [
    path.join(userData, 'python-venv'),
    path.join(appDataRoot, 'Atlas Studio', 'python-venv'),
    path.join(appDataRoot, 'Atlas Studio Dev', 'python-venv'),
  ]
  const seen = new Set<string>()
  for (const dir of venvDirs) {
    const key = path.resolve(dir).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    for (const rel of [path.join('Scripts', 'python.exe'), path.join('bin', 'python')]) {
      const cand = path.join(dir, rel)
      if (fs.existsSync(cand)) {
        return { command: cand, prefix: [], path: cand }
      }
    }
  }

  // 2) Verifica Python do sistema via `where.exe` silencioso (ignorando stub da Microsoft Store)
  for (const [name, prefix] of [
    ['py', ['-3']],
    ['python', []],
    ['python3', []],
  ] as const) {
    const found = await silentProcessManager.findExecutableOnPath([name], {
      timeoutMs: 5_000,
      ignoreWindowsApps: true,
    })
    if (found) {
      return { command: found, prefix: [...prefix], path: found }
    }
  }
  return null
}

let cachedDiagnostics: { at: number; data: Omit<MusicEnvironmentDiagnostics, 'antigravityConnected' | 'antigravityMessage'> } | null = null

export async function diagnoseMusicEnvironment(
  antigravity?: AntigravityService | null,
  forceRefresh = false,
): Promise<MusicEnvironmentDiagnostics> {
  const agyStatus = antigravity?.getStatus()
  const antigravityConnected = Boolean(agyStatus?.connected && agyStatus?.authenticated)
  const antigravityMessage = agyStatus?.message || (antigravityConnected ? 'Conectado' : 'Desconectado')

  if (!forceRefresh && cachedDiagnostics && Date.now() - cachedDiagnostics.at < 120_000) {
    return {
      ...cachedDiagnostics.data,
      antigravityConnected,
      antigravityMessage,
    }
  }

  const warnings: string[] = []
  const ffmpegPath = resolveFfmpegPath()
  const ffmpegAvailable = Boolean(ffmpegPath && (fs.existsSync(ffmpegPath) || (await runQuickCommand(ffmpegPath, ['-version'], 4_000)).code === 0))
  if (!ffmpegAvailable) warnings.push('FFmpeg não encontrado — necessário para decodificação e exportação de áudio.')

  const py = await resolvePythonExecutable()
  let pythonVersion: string | null = null
  let fasterWhisperAvailable = false
  let demucsAvailable = false
  let onnxVocalAvailable = false
  let gpuAvailable = false
  let gpuDetail: string | null = null

  if (py) {
    const probeScript = [
      'import importlib.util, json, sys',
      'fw = importlib.util.find_spec("faster_whisper") is not None',
      'dm = importlib.util.find_spec("demucs") is not None',
      'ox = importlib.util.find_spec("onnxruntime") is not None',
      'gpu = False; gpu_name = None',
      'try:',
      ' import torch',
      ' if torch.cuda.is_available(): gpu = True; gpu_name = torch.cuda.get_device_name(0)',
      'except Exception: pass',
      'print(json.dumps({"v": sys.version.split()[0], "fw": fw, "dm": dm, "ox": ox, "gpu": gpu, "gpuName": gpu_name}))',
    ].join('\n')
    const res = await runQuickCommand(py.command, [...py.prefix, '-c', probeScript], 12_000)
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        v?: string
        fw?: boolean
        dm?: boolean
        ox?: boolean
        gpu?: boolean
        gpuName?: string | null
      }
      pythonVersion = parsed.v ?? null
      fasterWhisperAvailable = Boolean(parsed.fw)
      demucsAvailable = Boolean(parsed.dm)
      onnxVocalAvailable = Boolean(parsed.ox)
      gpuAvailable = Boolean(parsed.gpu)
      gpuDetail = parsed.gpuName ?? null
    } catch {
      warnings.push('Python encontrado, mas não foi possível inspecionar os módulos instalados.')
    }
  } else {
    warnings.push('Python não encontrado — transcrição local (Whisper) e separação Demucs ficam indisponíveis; análise DSP nativa continua operacional.')
  }

  if (py && !fasterWhisperAvailable) {
    warnings.push('faster-whisper ausente no Python (alinhamento automático de legenda indisponível; importação de SRT continua operacional).')
  }
  if (!demucsAvailable) {
    warnings.push('Demucs não instalado — usando separação estéreo centro/lado + análise espectral/harmônica nativa (sem download automático de modelos).')
  }
  if (os.freemem() < 512 * 1024 * 1024) {
    warnings.push('Memória RAM livre baixa (< 512 MB) — processamento pesado será executado com concorrência reduzida.')
  }

  const base = {
    ffmpegAvailable,
    ffmpegPath: ffmpegAvailable ? ffmpegPath : null,
    pythonAvailable: Boolean(py),
    pythonVersion,
    pythonPath: py?.path ?? null,
    fasterWhisperAvailable,
    demucsAvailable,
    onnxVocalAvailable,
    gpuAvailable,
    gpuDetail,
    warnings,
  }
  cachedDiagnostics = { at: Date.now(), data: base }

  return {
    ...base,
    antigravityConnected,
    antigravityMessage,
  }
}

function stemCacheDir(audioHash: string): string {
  return path.join(getUserDataPath(), 'music-intelligence', 'stems', audioHash)
}

/**
 * Reamostra linearmente o stem decodificado (ex.: Demucs 44.1 kHz -> 14.7 kHz) para a taxa exata de
 * análise do master (ex.: 48 kHz -> 16 kHz), evitando deriva temporal progressiva ao cruzar stems e master.
 */
function alignStemSampleRate(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (samples.length === 0 || fromRate <= 0 || toRate <= 0 || Math.abs(fromRate - toRate) <= 1) {
    return samples
  }
  const targetLen = Math.max(1, Math.round((samples.length * toRate) / fromRate))
  if (Math.abs(targetLen - samples.length) <= 4) return samples
  const out = new Float32Array(targetLen)
  const ratio = (samples.length - 1) / Math.max(1, targetLen - 1)
  for (let i = 0; i < targetLen; i += 1) {
    const pos = i * ratio
    const lo = Math.floor(pos)
    const hi = Math.min(samples.length - 1, lo + 1)
    const frac = pos - lo
    out[i] = samples[lo]! * (1 - frac) + samples[hi]! * frac
  }
  return out
}

/**
 * Tenta obter stems separados (voz + acompanhamento) a partir do cache em disco ou do Demucs local.
 * Nunca baixa modelos pesados automaticamente se Demucs não estiver instalado; cai de forma limpa
 * e transparente para separação DSP estéreo/mono.
 */
export async function separateAudioSources(input: {
  sourcePath: string
  audioHash: string
  channels: number
  analysisSampleRate: number
  signal?: AbortSignal
}): Promise<SeparatedStemsResult> {
  const dir = stemCacheDir(input.audioHash)
  const vocalPath = path.join(dir, 'vocals.wav')
  const accompPath = path.join(dir, 'no_vocals.wav')

  // 1) Cache em disco de stems já separados
  if (fs.existsSync(vocalPath) && fs.existsSync(accompPath)) {
    try {
      const vDec = decodeWavPcmStereoAndMono(fs.readFileSync(vocalPath), input.analysisSampleRate)
      const aDec = decodeWavPcmStereoAndMono(fs.readFileSync(accompPath), input.analysisSampleRate)
      return {
        mode: 'demucs_stems',
        vocalStem: alignStemSampleRate(vDec.mono, vDec.analysisSampleRate, input.analysisSampleRate),
        accompanimentStem: alignStemSampleRate(aDec.mono, aDec.analysisSampleRate, input.analysisSampleRate),
        cacheHit: true,
        detail: 'Stems vocais/instrumentais reaproveitados do cache local.',
      }
    } catch {
      /* cache corrompido: tenta regenerar ou cai para DSP */
    }
  }

  // 2) Se Demucs estiver instalado no ambiente Python isolado/sistema, executa separação 2-stems
  const diag = await diagnoseMusicEnvironment(null)
  if (diag.pythonAvailable && diag.demucsAvailable && diag.pythonPath) {
    try {
      const outBase = path.join(dir, 'raw')
      fs.mkdirSync(outBase, { recursive: true })
      const device = diag.gpuAvailable ? 'cuda' : 'cpu'
      const res = await runQuickCommand(
        diag.pythonPath,
        ['-m', 'demucs', '--two-stems=vocals', '-n', 'htdemucs', '-d', device, '-o', outBase, input.sourcePath],
        8 * 60_000,
        input.signal,
      )
      if (input.signal?.aborted) throw new Error('Análise cancelada pelo usuário.')
      if (res.code === 0) {
        const stemBase = path.basename(input.sourcePath, path.extname(input.sourcePath))
        const genVocals = path.join(outBase, 'htdemucs', stemBase, 'vocals.wav')
        const genAccomp = path.join(outBase, 'htdemucs', stemBase, 'no_vocals.wav')
        if (fs.existsSync(genVocals) && fs.existsSync(genAccomp)) {
          fs.copyFileSync(genVocals, vocalPath)
          fs.copyFileSync(genAccomp, accompPath)
          fs.rmSync(outBase, { recursive: true, force: true })
          const vDec = decodeWavPcmStereoAndMono(fs.readFileSync(vocalPath), input.analysisSampleRate)
          const aDec = decodeWavPcmStereoAndMono(fs.readFileSync(accompPath), input.analysisSampleRate)
          return {
            mode: 'demucs_stems',
            vocalStem: alignStemSampleRate(vDec.mono, vDec.analysisSampleRate, input.analysisSampleRate),
            accompanimentStem: alignStemSampleRate(aDec.mono, aDec.analysisSampleRate, input.analysisSampleRate),
            cacheHit: false,
            detail: `Stems separados via Demucs (${device.toUpperCase()}).`,
          }
        }
      }
      fs.rmSync(outBase, { recursive: true, force: true })
      logger.warn('music_intelligence.demucs_fallback', { stderr: res.stderr.slice(-240) })
    } catch (error) {
      if (input.signal?.aborted) throw error
      logger.warn('music_intelligence.demucs_error', {
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // 3) Fallback transparente: DSP nativo sobre estéreo (centro/lado) ou mono (espectral/harmônico)
  const mode: StemSeparationMode = input.channels >= 2 ? 'stereo_spectral_dsp' : 'mono_spectral_dsp'
  return {
    mode,
    vocalStem: null,
    accompanimentStem: null,
    cacheHit: false,
    detail:
      mode === 'stereo_spectral_dsp'
        ? 'Análise estéreo centro/lado + formantes vocais e harmonicidade (DSP nativo).'
        : 'Análise espectral/harmônica vocal sobre áudio mono (DSP nativo).',
  }
}

export interface VocalStemFileResult {
  available: boolean
  vocalPath: string | null
  cacheHit: boolean
  detail: string
}

/**
 * Localiza ou gera (via Demucs local, sem downloads silenciosos se ausente) o arquivo `vocals.wav`
 * em cache para uma faixa, permitindo gerar LipSync a partir do vocal isolado enquanto a exportação
 * final do Editor preserva integralmente a música original completa.
 */
export async function ensureVocalStemFile(input: {
  sourcePath: string
  audioHash: string
  signal?: AbortSignal
}): Promise<VocalStemFileResult> {
  const dir = stemCacheDir(input.audioHash)
  const vocalPath = path.join(dir, 'vocals.wav')
  if (fs.existsSync(vocalPath) && fs.statSync(vocalPath).size > 44) {
    return {
      available: true,
      vocalPath,
      cacheHit: true,
      detail: 'Vocal isolado (vocals.wav) reutilizado do cache local do Demucs.',
    }
  }
  const separated = await separateAudioSources({
    sourcePath: input.sourcePath,
    audioHash: input.audioHash,
    channels: 2,
    analysisSampleRate: 16_000,
    signal: input.signal,
  })
  if (separated.mode === 'demucs_stems' && fs.existsSync(vocalPath) && fs.statSync(vocalPath).size > 44) {
    return {
      available: true,
      vocalPath,
      cacheHit: separated.cacheHit,
      detail: separated.detail,
    }
  }
  return {
    available: false,
    vocalPath: null,
    cacheHit: false,
    detail:
      'Vocal isolado indisponível (Demucs não instalado ou separação não concluída). Usando áudio original completo.',
  }
}
