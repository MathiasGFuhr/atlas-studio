import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import {
  IDLE_LOCAL_ENVIRONMENT_PROGRESS,
  type LocalEnvironmentInstallOptions,
  type LocalEnvironmentInstallPhase,
  type LocalEnvironmentInstallProgress,
  type LocalEnvironmentStatus,
} from '../../../shared/localEnvironment'
import { resolveFfmpegPath } from '../audio/ffmpeg'
import { detectFlowPilotInstallDir } from '../flow/video/FlowPilotServiceManager'
import { logger } from '../logging/logger'
import { clearMusicEnvironmentDiagnosticsCache } from '../musicIntelligence/SourceSeparationService'
import { silentProcessManager } from '../process/SilentProcessManager'
import { listCachedFasterWhisperModels } from '../shorts/transcribeLocal'
import {
  buildPythonRuntimeEnv,
  detectSystemChromePath,
  isDemucsModelCached,
  resolveAudioRuntimeHome,
  resolveAudioRuntimeVenvPython,
  resolveBundledUvPath,
  resolveManagedAudioPython,
} from './pythonDiscovery'

const UV_RELEASE_VERSION = '0.14.0'
const UV_WINDOWS_ZIP_URL =
  'https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip'
const UV_WINDOWS_ZIP_SHA256 = '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f'

const PYTHON_VERSION_PIN = '3.11'
const PYTORCH_CPU_INDEX = 'https://download.pytorch.org/whl/cpu'
const PYTORCH_CU124_INDEX = 'https://download.pytorch.org/whl/cu124'

export interface LocalEnvironmentServiceDeps {
  audioRuntimeHome?: string | null
  runCommand?: (input: {
    command: string
    args: string[]
    cwd?: string
    env?: NodeJS.ProcessEnv
    timeoutMs?: number
    signal?: AbortSignal
    label: string
    stageLabel?: string
    onLine?: (line: string) => void
  }) => Promise<{ code: number | null; stdout: string; stderr: string; cancelled?: boolean }>
  fetchImpl?: typeof fetch
  detectChrome?: () => string | null
  detectFlowPilot?: () => string | null
  detectFfmpeg?: () => string
  detectUv?: () => Promise<{ path: string | null; bundled: boolean }>
  listWhisperModels?: () => string[]
  hasDemucsModel?: () => boolean
  skipSystemPythonFallback?: boolean
}

type ProgressListener = (progress: LocalEnvironmentInstallProgress) => void

function readFlowPilotPackageVersion(installDir: string | null): string | null {
  if (!installDir) return null
  try {
    const pkgPath = path.join(installDir, 'package.json')
    if (!fs.existsSync(pkgPath)) return null
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string }
    return parsed.version?.trim() || null
  } catch {
    return null
  }
}

function isBundledFlowPilotPath(installDir: string | null): boolean {
  if (!installDir) return false
  const normalized = path.resolve(installDir).toLowerCase()
  const resPath = (process as { resourcesPath?: string }).resourcesPath
  if (resPath && normalized.startsWith(path.resolve(resPath, 'flowpilot').toLowerCase())) {
    return true
  }
  return normalized.startsWith(path.resolve(process.cwd(), 'build-runtime', 'flowpilot').toLowerCase())
}

function isBundledFfmpegPath(ffmpegPath: string | null): boolean {
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) return false
  const normalized = path.resolve(ffmpegPath).toLowerCase()
  const resPath = (process as { resourcesPath?: string }).resourcesPath
  if (resPath && normalized.startsWith(path.resolve(resPath).toLowerCase())) return true
  return normalized.includes('ffmpeg-static')
}

export class LocalEnvironmentService {
  private readonly deps: LocalEnvironmentServiceDeps
  private progress: LocalEnvironmentInstallProgress = { ...IDLE_LOCAL_ENVIRONMENT_PROGRESS }
  private readonly listeners = new Set<ProgressListener>()
  private inFlight: Promise<LocalEnvironmentStatus> | null = null
  private activeAbort: AbortController | null = null
  private cachedStatus: { at: number; data: LocalEnvironmentStatus } | null = null

  constructor(deps: LocalEnvironmentServiceDeps = {}) {
    this.deps = deps
  }

  onProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getProgress(): LocalEnvironmentInstallProgress {
    return { ...this.progress }
  }

  private emitProgress(patch: Partial<LocalEnvironmentInstallProgress>): void {
    this.progress = { ...this.progress, ...patch }
    const snapshot = { ...this.progress }
    for (const listener of this.listeners) {
      try {
        listener(snapshot)
      } catch {
        /* listener externo não deve interromper o instalador */
      }
    }
  }

  private async execManaged(input: {
    command: string
    args: string[]
    cwd?: string
    env?: NodeJS.ProcessEnv
    timeoutMs?: number
    signal?: AbortSignal
    label: string
    stageLabel?: string
    onLine?: (line: string) => void
  }): Promise<{ code: number | null; stdout: string; stderr: string; cancelled?: boolean }> {
    if (this.deps.runCommand) {
      return this.deps.runCommand(input)
    }
    const res = await silentProcessManager.runManaged({
      command: input.command,
      args: input.args,
      cwd: input.cwd,
      env: input.env,
      timeoutMs: input.timeoutMs ?? 15 * 60_000,
      signal: input.signal,
      category: 'python',
      label: input.label,
      agentOrService: 'Ambiente Local Atlas',
      stageLabel: input.stageLabel ?? input.label,
      trackInMonitor: true,
      maxCaptureChars: 128_000,
    })
    return {
      code: res.code,
      stdout: res.stdout,
      stderr: res.stderr,
      cancelled: res.cancelled,
    }
  }

  private async probeNvidiaGpu(): Promise<{ detected: boolean; name: string | null }> {
    try {
      const res = await this.execManaged({
        command: process.platform === 'win32' ? 'nvidia-smi.exe' : 'nvidia-smi',
        args: ['--query-gpu=name', '--format=csv,noheader'],
        timeoutMs: 4_000,
        label: 'Diagnóstico · GPU NVIDIA',
      })
      if (res.code === 0) {
        const firstLine = res.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean)
        if (firstLine) return { detected: true, name: firstLine }
      }
    } catch {
      /* sem GPU NVIDIA */
    }
    return { detected: false, name: null }
  }

  private async probePythonModules(python: {
    command: string
    prefix: string[]
  }): Promise<{
    version: string | null
    fasterWhisper: boolean
    demucs: boolean
    torchCuda: boolean
    torchGpuName: string | null
  }> {
    const script = [
      'import importlib.util, json, sys',
      'fw = importlib.util.find_spec("faster_whisper") is not None',
      'dm = importlib.util.find_spec("demucs") is not None',
      'gpu = False; gpu_name = None',
      'try:',
      ' import torch',
      ' if torch.cuda.is_available(): gpu = True; gpu_name = torch.cuda.get_device_name(0)',
      'except Exception: pass',
      'print(json.dumps({"v": sys.version.split()[0], "fw": fw, "dm": dm, "gpu": gpu, "gpuName": gpu_name}))',
    ].join('\n')
    try {
      const res = await this.execManaged({
        command: python.command,
        args: [...python.prefix, '-c', script],
        env: buildPythonRuntimeEnv(),
        timeoutMs: 12_000,
        label: 'Diagnóstico · Motor de Áudio Python',
      })
      if (res.code === 0 && res.stdout.trim()) {
        const parsed = JSON.parse(res.stdout.trim()) as {
          v?: string
          fw?: boolean
          dm?: boolean
          gpu?: boolean
          gpuName?: string | null
        }
        return {
          version: parsed.v ?? null,
          fasterWhisper: Boolean(parsed.fw),
          demucs: Boolean(parsed.dm),
          torchCuda: Boolean(parsed.gpu),
          torchGpuName: parsed.gpuName ?? null,
        }
      }
    } catch {
      /* fallback */
    }
    return { version: null, fasterWhisper: false, demucs: false, torchCuda: false, torchGpuName: null }
  }

  async getStatus(opts?: { forceRefresh?: boolean }): Promise<LocalEnvironmentStatus> {
    if (
      !opts?.forceRefresh &&
      !this.progress.running &&
      this.cachedStatus &&
      Date.now() - this.cachedStatus.at < 30_000
    ) {
      return {
        ...this.cachedStatus.data,
        installProgress: this.getProgress(),
      }
    }

    const installHome = resolveAudioRuntimeHome(this.deps.audioRuntimeHome)

    // 1) FFmpeg
    const ffmpegRaw = (this.deps.detectFfmpeg ?? resolveFfmpegPath)()
    const ffmpegReady = Boolean(ffmpegRaw && (fs.existsSync(ffmpegRaw) || !path.isAbsolute(ffmpegRaw)))
    const ffmpegBundled = isBundledFfmpegPath(ffmpegRaw)

    // 2) FlowPilot + Chrome
    const flowPilotDir = (this.deps.detectFlowPilot ?? detectFlowPilotInstallDir)()
    const flowPilotReady = Boolean(flowPilotDir)
    const flowPilotBundled = isBundledFlowPilotPath(flowPilotDir)
    const flowPilotVersion = readFlowPilotPackageVersion(flowPilotDir)
    const chromePath = (this.deps.detectChrome ?? detectSystemChromePath)()

    // 3) uv
    const uvInfo = await (this.deps.detectUv ?? resolveBundledUvPath)()

    // 4) Python + Whisper + Demucs + GPU
    const py = await resolveManagedAudioPython({
      audioRuntimeHome: installHome,
      skipSystemFallback: this.deps.skipSystemPythonFallback,
    })
    const cachedWhisperModels = (this.deps.listWhisperModels ?? listCachedFasterWhisperModels)()
    const demucsModelReady = (this.deps.hasDemucsModel ?? isDemucsModelCached)()

    let pythonVersion: string | null = null
    let fasterWhisperReady = false
    let demucsReady = false
    let gpuDetected = false
    let gpuName: string | null = null

    if (py) {
      const probe = await this.probePythonModules(py)
      pythonVersion = probe.version
      fasterWhisperReady = probe.fasterWhisper
      demucsReady = probe.demucs
      if (probe.torchCuda) {
        gpuDetected = true
        gpuName = probe.torchGpuName
      }
    }
    if (!gpuDetected) {
      const nvidia = await this.probeNvidiaGpu()
      gpuDetected = nvidia.detected
      gpuName = nvidia.name
    }

    const audioReady = Boolean(py && fasterWhisperReady && demucsReady)

    const status: LocalEnvironmentStatus = {
      checkedAt: new Date().toISOString(),
      overallReady: ffmpegReady && flowPilotReady && audioReady,
      ffmpeg: {
        ready: ffmpegReady,
        bundled: ffmpegBundled,
        path: ffmpegReady ? ffmpegRaw : null,
      },
      flowPilot: {
        ready: flowPilotReady,
        bundled: flowPilotBundled,
        version: flowPilotVersion,
        installDir: flowPilotDir,
        chromeDetected: Boolean(chromePath),
        chromePath,
      },
      uv: {
        ready: Boolean(uvInfo.path),
        bundled: uvInfo.bundled,
        path: uvInfo.path,
      },
      audioEngine: {
        ready: audioReady,
        managedByAtlas: Boolean(py?.managedByAtlas),
        installHome,
        pythonReady: Boolean(py),
        pythonVersion,
        pythonPath: py?.path ?? null,
        fasterWhisperReady,
        demucsReady,
        cachedWhisperModels,
        demucsModelReady,
        gpuDetected,
        gpuName,
      },
      installProgress: this.getProgress(),
    }

    this.cachedStatus = { at: Date.now(), data: status }
    return status
  }

  private async ensureUvBinary(installHome: string, signal: AbortSignal): Promise<string> {
    const existing = await (this.deps.detectUv ?? resolveBundledUvPath)()
    if (existing.path && fs.existsSync(existing.path)) {
      return existing.path
    }
    if (process.platform !== 'win32') {
      throw new Error('Gerenciador uv não encontrado. Instale o uv ou utilize o instalador oficial Windows.')
    }

    this.emitProgress({
      phase: 'uv',
      percent: 10,
      message: 'Baixando gerenciador portátil uv...',
      detail: `uv v${UV_RELEASE_VERSION} (~15 MB)`,
    })

    const fetchFn = this.deps.fetchImpl ?? fetch
    const response = await fetchFn(UV_WINDOWS_ZIP_URL, {
      redirect: 'follow',
      signal,
      headers: { 'User-Agent': 'AtlasStudio-Setup/1.0' },
    })
    if (!response.ok) {
      throw new Error(`Não foi possível baixar o gerenciador uv (HTTP ${response.status}).`)
    }
    const buf = Buffer.from(await response.arrayBuffer())
    const actualHash = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase()
    if (actualHash !== UV_WINDOWS_ZIP_SHA256) {
      throw new Error('Verificação de integridade (SHA-256) do gerenciador uv falhou.')
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-uv-dl-'))
    try {
      const zipPath = path.join(tmpDir, 'uv.zip')
      fs.writeFileSync(zipPath, buf)
      const extractDir = path.join(tmpDir, 'out')
      fs.mkdirSync(extractDir, { recursive: true })
      const extract = await this.execManaged({
        command: 'tar',
        args: ['-xf', zipPath, '-C', extractDir],
        timeoutMs: 60_000,
        signal,
        label: 'Extrair uv portátil',
      })
      if (extract.cancelled || signal.aborted) throw new Error('CANCELLED')
      if (extract.code !== 0) {
        throw new Error(`Falha ao extrair uv.exe: ${extract.stderr.slice(-240)}`)
      }
      const extractedExe = path.join(extractDir, 'uv.exe')
      if (!fs.existsSync(extractedExe)) {
        throw new Error('uv.exe não encontrado após extração.')
      }
      const targetDir = path.join(installHome, 'tools', 'uv')
      fs.mkdirSync(targetDir, { recursive: true })
      const targetExe = path.join(targetDir, 'uv.exe')
      fs.copyFileSync(extractedExe, targetExe)
      return targetExe
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  async installAudioRuntime(options: LocalEnvironmentInstallOptions = {}): Promise<LocalEnvironmentStatus> {
    if (this.inFlight) return this.inFlight
    this.inFlight = this.doInstallAudioRuntime(options).finally(() => {
      this.inFlight = null
      this.activeAbort = null
    })
    return this.inFlight
  }

  cancelInstall(): boolean {
    if (!this.activeAbort || !this.progress.running) return false
    this.activeAbort.abort()
    this.emitProgress({
      running: false,
      phase: 'cancelled',
      message: 'Preparação cancelada pelo usuário.',
      detail: 'Você pode retomar a qualquer momento em 1 clique.',
      finishedAt: new Date().toISOString(),
      error: null,
    })
    return true
  }

  private async doInstallAudioRuntime(
    options: LocalEnvironmentInstallOptions,
  ): Promise<LocalEnvironmentStatus> {
    const abort = new AbortController()
    this.activeAbort = abort
    const startedAt = new Date().toISOString()
    const installHome = resolveAudioRuntimeHome(this.deps.audioRuntimeHome)
    const pythonInstallDir = path.join(installHome, 'python')
    const venvDir = path.join(installHome, 'venv')
    const cacheDir = path.join(installHome, 'cache')
    const venvPython = resolveAudioRuntimeVenvPython(installHome)
    const whisperModel = options.whisperModel === 'medium' ? 'medium' : 'small'
    const includeDemucs = options.includeDemucs !== false

    const step = (phase: LocalEnvironmentInstallPhase, percent: number, message: string, detail: string | null = null) => {
      this.emitProgress({
        running: true,
        phase,
        percent,
        message,
        detail,
        startedAt,
        finishedAt: null,
        error: null,
      })
    }

    try {
      fs.mkdirSync(installHome, { recursive: true })
      fs.mkdirSync(pythonInstallDir, { recursive: true })
      fs.mkdirSync(cacheDir, { recursive: true })

      step('checking', 5, 'Verificando ambiente e hardware...', installHome)
      const nvidia = options.preferGpu ? await this.probeNvidiaGpu() : { detected: false, name: null }
      const useCuda = Boolean(options.preferGpu && nvidia.detected)
      if (abort.signal.aborted) throw new Error('CANCELLED')

      // 1) Garante uv.exe (usa embutido ou baixa oficial com SHA-256)
      const uvExe = await this.ensureUvBinary(installHome, abort.signal)
      if (abort.signal.aborted) throw new Error('CANCELLED')

      const uvEnv: NodeJS.ProcessEnv = {
        ...buildPythonRuntimeEnv(),
        UV_PYTHON_INSTALL_DIR: pythonInstallDir,
        UV_CACHE_DIR: cacheDir,
        UV_PYTHON_PREFERENCE: 'only-managed',
      }

      // 2) Instala Python 3.11 portátil isolado
      step('python', 20, `Instalando Python ${PYTHON_VERSION_PIN} isolado...`, 'Sem alterar o Windows nem pedir administrador')
      const pyInstall = await this.execManaged({
        command: uvExe,
        args: ['python', 'install', PYTHON_VERSION_PIN],
        env: uvEnv,
        timeoutMs: 10 * 60_000,
        signal: abort.signal,
        label: `Instalar Python ${PYTHON_VERSION_PIN} portátil`,
        stageLabel: 'Baixando Python portátil isolado...',
      })
      if (pyInstall.cancelled || abort.signal.aborted) throw new Error('CANCELLED')
      if (pyInstall.code !== 0) {
        throw new Error(
          `Falha ao baixar Python ${PYTHON_VERSION_PIN}: ${(pyInstall.stderr || pyInstall.stdout).trim().slice(-320)}`,
        )
      }

      // 3) Cria venv isolado
      step('venv', 32, 'Criando ambiente isolado de áudio...', venvDir)
      const venvArgs = ['venv', venvDir, '--python', PYTHON_VERSION_PIN, '--clear']
      const venvCreate = await this.execManaged({
        command: uvExe,
        args: venvArgs,
        env: uvEnv,
        timeoutMs: 5 * 60_000,
        signal: abort.signal,
        label: 'Criar ambiente isolado de áudio',
        stageLabel: 'Preparando ambiente virtual isolado...',
      })
      if (venvCreate.cancelled || abort.signal.aborted) throw new Error('CANCELLED')
      if (venvCreate.code !== 0) {
        throw new Error(
          `Falha ao criar ambiente isolado: ${(venvCreate.stderr || venvCreate.stdout).trim().slice(-320)}`,
        )
      }

      // 4) Instala PyTorch + Faster Whisper + Demucs
      const torchIndex = useCuda ? PYTORCH_CU124_INDEX : PYTORCH_CPU_INDEX
      step(
        'packages',
        42,
        useCuda
          ? `Instalando PyTorch CUDA (${nvidia.name}) + Whisper + Demucs...`
          : 'Instalando Faster Whisper, Demucs e PyTorch...',
        'Download único salvo fora da pasta do programa (mantido após atualizações)',
      )
      const packages = ['torch', 'torchaudio', 'soundfile', 'faster-whisper']
      if (includeDemucs) packages.push('demucs')

      const pipInstall = await this.execManaged({
        command: uvExe,
        args: [
          'pip',
          'install',
          '--python',
          venvPython,
          '--index-strategy',
          'unsafe-best-match',
          '--extra-index-url',
          torchIndex,
          ...packages,
        ],
        env: uvEnv,
        timeoutMs: 30 * 60_000,
        signal: abort.signal,
        label: 'Instalar Faster Whisper e Demucs',
        stageLabel: 'Baixando e instalando bibliotecas de áudio...',
      })
      if (pipInstall.cancelled || abort.signal.aborted) throw new Error('CANCELLED')
      if (pipInstall.code !== 0) {
        throw new Error(
          `Falha ao instalar bibliotecas de áudio: ${(pipInstall.stderr || pipInstall.stdout).trim().slice(-360)}`,
        )
      }

      // 5) Pré-download dos modelos essenciais (Whisper + Demucs htdemucs)
      step(
        'models',
        76,
        `Baixando modelos de transcrição (${whisperModel}) e separação vocal...`,
        'Garante que a primeira análise de música já funcione de imediato',
      )
      const preloadScript = [
        'import json, sys',
        `model_name = ${JSON.stringify(whisperModel)}`,
        `include_demucs = ${includeDemucs ? 'True' : 'False'}`,
        'from faster_whisper import WhisperModel',
        'WhisperModel(model_name, device="cpu", compute_type="int8")',
        'if include_demucs:',
        '    from demucs.pretrained import get_model',
        '    get_model("htdemucs")',
        'print(json.dumps({"ok": True, "whisperModel": model_name, "demucs": include_demucs}))',
      ].join('\n')

      const modelDownload = await this.execManaged({
        command: venvPython,
        args: ['-c', preloadScript],
        env: buildPythonRuntimeEnv(),
        timeoutMs: 25 * 60_000,
        signal: abort.signal,
        label: 'Baixar modelos Whisper e Demucs',
        stageLabel: 'Baixando modelos neurais de áudio...',
      })
      if (modelDownload.cancelled || abort.signal.aborted) throw new Error('CANCELLED')
      if (modelDownload.code !== 0) {
        throw new Error(
          `Bibliotecas instaladas, mas falhou ao baixar os modelos iniciais: ${(modelDownload.stderr || modelDownload.stdout).trim().slice(-360)}`,
        )
      }

      // 6) Validação final e limpeza do cache temporário do uv
      step('validating', 94, 'Validando motor de áudio instalado...', 'Conferindo Whisper, Demucs e FFmpeg')
      const probe = await this.probePythonModules({ command: venvPython, prefix: [] })
      if (!probe.fasterWhisper || (includeDemucs && !probe.demucs)) {
        throw new Error('A validação pós-instalação não encontrou faster-whisper ou demucs no ambiente isolado.')
      }

      try {
        fs.rmSync(cacheDir, { recursive: true, force: true })
      } catch {
        /* limpeza de cache é melhor esforço */
      }

      fs.writeFileSync(
        path.join(installHome, 'state.json'),
        JSON.stringify(
          {
            schemaVersion: 1,
            installedAt: new Date().toISOString(),
            atlasVersion: app?.getVersion?.() ?? 'dev',
            pythonVersion: probe.version,
            whisperModel,
            includeDemucs,
            useCuda,
          },
          null,
          2,
        ),
        'utf8',
      )

      clearMusicEnvironmentDiagnosticsCache()
      this.cachedStatus = null

      this.emitProgress({
        running: false,
        phase: 'done',
        percent: 100,
        message: 'Motor de áudio pronto para uso.',
        detail: `Python ${probe.version ?? PYTHON_VERSION_PIN} · Whisper (${whisperModel})${includeDemucs ? ' · Demucs' : ''}`,
        finishedAt: new Date().toISOString(),
        error: null,
      })

      logger.info('local_environment.audio_runtime.installed', {
        installHome,
        pythonVersion: probe.version,
        whisperModel,
        includeDemucs,
        useCuda,
      })

      return await this.getStatus({ forceRefresh: true })
    } catch (error) {
      const isCancelled =
        abort.signal.aborted || (error instanceof Error && error.message === 'CANCELLED')
      if (isCancelled) {
        this.emitProgress({
          running: false,
          phase: 'cancelled',
          message: 'Preparação cancelada.',
          detail: 'Nenhuma alteração foi feita no sistema.',
          finishedAt: new Date().toISOString(),
          error: null,
        })
      } else {
        const message =
          error instanceof Error ? error.message : 'Erro inesperado ao preparar o motor de áudio.'
        logger.warn('local_environment.audio_runtime.install_failed', { message })
        this.emitProgress({
          running: false,
          phase: 'error',
          message: 'Não foi possível concluir a preparação do motor de áudio.',
          detail: message,
          finishedAt: new Date().toISOString(),
          error: message,
        })
      }
      this.cachedStatus = null
      return await this.getStatus({ forceRefresh: true })
    }
  }
}

export const localEnvironmentService = new LocalEnvironmentService()
