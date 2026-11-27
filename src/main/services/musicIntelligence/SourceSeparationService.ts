import { spawn } from 'node:child_process'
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

function runQuickCommand(
  cmd: string,
  args: string[],
  timeoutMs = 10_000,
  signal?: AbortSignal,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ code: 1, stdout: '', stderr: 'aborted' })
      return
    }
    const child = spawn(cmd, args, { windowsHide: true, shell: false })
    let settled = false
    let stdout = ''
    let stderr = ''
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve({ code, stdout, stderr })
    }
    const onAbort = () => {
      try {
        child.kill('SIGKILL')
      } catch {
        try {
          child.kill()
        } catch {
          /* ignore */
        }
      }
      finish(1)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      onAbort()
    }, timeoutMs)
    child.stdout?.on('data', (b: Buffer) => {
      if (stdout.length < 64_000) stdout += b.toString('utf8')
    })
    child.stderr?.on('data', (b: Buffer) => {
      if (stderr.length < 64_000) stderr += b.toString('utf8')
    })
    child.on('error', () => finish(1))
    child.on('close', (code) => finish(code))
  })
}

async function resolvePythonExecutable(): Promise<{ command: string; prefix: string[]; path: string } | null> {
  // 1) Verifica ambiente virtual isolado do Atlas (se já provisionado pelo usuário/instalador)
  const venvCandidates = [
    path.join(getUserDataPath(), 'python-venv', 'Scripts', 'python.exe'),
    path.join(getUserDataPath(), 'python-venv', 'bin', 'python'),
  ]
  for (const cand of venvCandidates) {
    if (fs.existsSync(cand)) {
      return { command: cand, prefix: [], path: cand }
    }
  }

  // 2) Verifica Python do sistema via `where` (ignorando stub da Microsoft Store)
  const finder = process.platform === 'win32' ? 'where' : 'which'
  for (const [name, prefix] of [
    ['py', ['-3']],
    ['python', []],
    ['python3', []],
  ] as const) {
    const res = await runQuickCommand(finder, [name], 5_000)
    const found = res.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => Boolean(l) && !l.toLowerCase().includes('windowsapps'))
    if (res.code === 0 && found) {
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
        vocalStem: vDec.mono,
        accompanimentStem: aDec.mono,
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
            vocalStem: vDec.mono,
            accompanimentStem: aDec.mono,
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
