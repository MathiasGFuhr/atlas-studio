/**
 * Fase 4 — OpenCV, PySceneDetect e Inteligência Musical Avançada (Worker Python Isolado).
 *
 * Executa `resources/creative-runtime/vision_worker.py` dentro do venv isolado compartilhado
 * (`D:\AtlasStudio-CreativeRuntime\envs\python-vision`) sob a política do `CreativeSandboxService`
 * (`python -I`, ambiente sanitizado sem credenciais, rede desativada e caminhos validados).
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type { CreativeSandboxPolicy } from '../../../shared/creativeRuntime/sandboxAndDeps'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { CreativeSandboxService, defaultCreativeSandboxService } from './CreativeSandboxService'

export interface OpenCvFrameSample {
  frameIndex: number
  timeSec: number
  sharpnessLaplacian: number
  brightnessMean: number
  contrastStd: number
  darkClipRatio: number
  brightClipRatio: number
  motionOpticalFlow: number
  faces: Array<{ x: number; y: number; w: number; h: number }>
  extractedFramePath: string | null
}

export interface OpenCvVideoInspectionResult {
  engine: 'opencv'
  opencvVersion: string
  videoPath: string
  width: number
  height: number
  fps: number
  totalFrames: number
  durationSec: number
  sampledCount: number
  summary: {
    meanSharpness: number
    minSharpness: number
    meanBrightness: number
    meanContrast: number
    meanMotion: number
    maxMotion: number
    facePresenceRatio: number
    likelyBlurry: boolean
  }
  samples: OpenCvFrameSample[]
}

export interface PySceneDetectResult {
  engine: 'pyscenedetect'
  detector: 'content' | 'adaptive'
  threshold: number
  videoPath: string
  fps: number
  sceneCount: number
  cutTimestampsSec: number[]
  meanShotDurationSec: number
  shotDurationStdDevSec: number
  repetitivePacingDetected: boolean
  scenes: Array<{
    index: number
    startSec: number
    endSec: number
    durationSec: number
    startFrame: number
    endFrame: number
  }>
}

export interface SubjectTrackingResult {
  engine: 'opencv_tracker'
  videoPath: string
  width: number
  height: number
  fps: number
  trackedFrames: number
  stability: {
    centerXStd: number
    centerYStd: number
    meanConfidence: number
  }
  track: Array<{
    frameIndex: number
    timeSec: number
    x: number
    y: number
    w: number
    h: number
    centerX: number
    centerY: number
    confidence: number
    method: string
  }>
}

export interface AdvancedMusicAnalysisResult {
  engine: 'librosa'
  librosaVersion: string
  audioPath: string
  sampleRate: number
  durationSec: number
  bpm: number
  beatCount: number
  beatsSec: number[]
  downbeatsSec: number[]
  onsetCount: number
  strongOnsetsSec: number[]
  energyCurve: Array<{ timeSec: number; energyNorm: number; spectralCentroidHz: number }>
  climaxTimestampsSec: number[]
  lowEnergyPausesSec: number[]
  artisticCutMarkers: Array<{ timeSec: number; strength: number; kind: string }>
  editorialGuidance: string
}

export function resolveCreativeWorkerScript(scriptFileName: string): string {
  const resourcesPath = typeof process.resourcesPath === 'string' ? process.resourcesPath.trim() : ''
  const appPath = typeof app?.getAppPath === 'function' ? String(app.getAppPath() ?? '').trim() : ''
  const isAsarAppPath = /app\.asar$/i.test(appPath)
  const candidates = [
    ...(app?.isPackaged && resourcesPath
      ? [path.join(resourcesPath, 'creative-runtime', scriptFileName)]
      : []),
    ...(isAsarAppPath
      ? [path.join(path.dirname(appPath), 'creative-runtime', scriptFileName)]
      : []),
    path.join(process.cwd(), 'resources', 'creative-runtime', scriptFileName),
    ...(appPath && !isAsarAppPath
      ? [path.join(appPath, 'resources', 'creative-runtime', scriptFileName)]
      : []),
    ...(resourcesPath && !app?.isPackaged
      ? [path.join(resourcesPath, 'creative-runtime', scriptFileName)]
      : []),
  ]
  const unique = Array.from(new Set(candidates))
  return unique.find((c) => fs.existsSync(c)) ?? unique[0]!
}

export class VisionAndMusicWorkerService {
  constructor(
    private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService,
    private readonly sandboxService: CreativeSandboxService = defaultCreativeSandboxService,
  ) {}

  resolveVisionPythonPath(runtimeHomeOverride?: string | null): string {
    const paths = this.runtimeService.getPaths(runtimeHomeOverride)
    const py =
      process.platform === 'win32'
        ? path.join(paths.pythonVisionEnvDir, 'Scripts', 'python.exe')
        : path.join(paths.pythonVisionEnvDir, 'bin', 'python')
    if (!fs.existsSync(py)) {
      throw new Error(
        `PYTHON_VISION_ENV_MISSING: Ambiente isolado python-vision não encontrado em ${py}. Execute prepare_dependency para provisioná-lo.`,
      )
    }
    return py
  }

  private async runVisionOp<T>(input: {
    op: string
    payload: Record<string, unknown>
    projectId: string
    runId?: string
    inputPaths?: string[]
    outputPaths?: string[]
    authorizedReadRoots?: string[]
    policy?: CreativeSandboxPolicy
    runtimeHomeOverride?: string | null
    timeoutMs?: number
    signal?: AbortSignal
  }): Promise<{ data: T; elapsedMs: number }> {
    const pyExe = this.resolveVisionPythonPath(input.runtimeHomeOverride)
    const workerScript = resolveCreativeWorkerScript('vision_worker.py')
    if (!fs.existsSync(workerScript)) {
      throw new Error(`Worker Python ausente: ${workerScript}`)
    }

    const extraReadRoots = [
      ...(input.authorizedReadRoots ?? []),
      ...(input.inputPaths ?? []).map((p) => path.dirname(path.resolve(p))),
    ]
    const policy =
      input.policy ??
      this.sandboxService.createProductionSandbox({
        projectId: input.projectId,
        runId: input.runId,
        authorizedProjectMediaRoots: extraReadRoots,
        authorizedOutputRoots: (input.outputPaths ?? []).map((p) => path.dirname(path.resolve(p))),
        allowNetwork: false,
        runtimeHomeOverride: input.runtimeHomeOverride,
      })

    const callId = crypto.randomUUID().slice(0, 8)
    const reqFile = path.join(policy.tempDir, `vision_${input.op}_${callId}.req.json`)
    const outFile = path.join(policy.tempDir, `vision_${input.op}_${callId}.out.json`)

    fs.writeFileSync(reqFile, JSON.stringify({ op: input.op, ...input.payload }, null, 2), 'utf8')

    const paths = this.runtimeService.ensureLayout(input.runtimeHomeOverride)
    const numbaCacheDir = path.join(paths.cacheDir, 'numba')
    fs.mkdirSync(numbaCacheDir, { recursive: true })

    const res = await this.sandboxService.runSandboxedWorker({
      command: pyExe,
      args: ['-I', workerScript, '--request', reqFile, '--output', outFile],
      policy,
      inputPaths: [...(input.inputPaths ?? []), reqFile],
      outputPaths: [...(input.outputPaths ?? []), outFile],
      label: `Creative Vision/Music · ${input.op}`,
      category: 'python',
      timeoutMs: input.timeoutMs ?? 180_000,
      signal: input.signal,
      extraSafeEnv: {
        NUMBA_CACHE_DIR: numbaCacheDir,
      },
    })

    if (res.blockedReason) {
      throw new Error(`CREATIVE_SANDBOX_BLOCKED: ${res.blockedReason}`)
    }

    if (!fs.existsSync(outFile)) {
      throw new Error(
        `Worker vision_worker.py (${input.op}) encerrou sem saída (código ${res.code}): ${res.stderr.slice(-600)}`,
      )
    }

    const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8')) as {
      ok: boolean
      data?: T
      error?: string
      elapsedMs?: number
    }
    if (!parsed.ok || !parsed.data) {
      throw new Error(parsed.error || `Worker falhou na operação ${input.op}.`)
    }
    return { data: parsed.data, elapsedMs: parsed.elapsedMs ?? res.elapsedMs }
  }

  async probeEnvironment(opts: { runtimeHomeOverride?: string | null } = {}) {
    const res = await this.runVisionOp<{
      schemaVersion: number
      pythonVersion: string
      packages: Record<string, string | null>
      onnxProviders: string[]
    }>({
      op: 'probe_env',
      payload: {},
      projectId: '_system_probe',
      runtimeHomeOverride: opts.runtimeHomeOverride,
      timeoutMs: 30_000,
    })
    return res.data
  }

  async inspectVideoOpenCv(input: {
    videoPath: string
    projectId: string
    runId?: string
    sampleCount?: number
    extractFramesDir?: string | null
    runtimeHomeOverride?: string | null
    signal?: AbortSignal
  }): Promise<OpenCvVideoInspectionResult> {
    const resolvedVideo = path.resolve(input.videoPath)
    const res = await this.runVisionOp<OpenCvVideoInspectionResult>({
      op: 'inspect_video_opencv',
      payload: {
        videoPath: resolvedVideo,
        sampleCount: input.sampleCount ?? 10,
        extractFramesDir: input.extractFramesDir ? path.resolve(input.extractFramesDir) : null,
      },
      projectId: input.projectId,
      runId: input.runId,
      inputPaths: [resolvedVideo],
      outputPaths: input.extractFramesDir ? [path.resolve(input.extractFramesDir)] : [],
      runtimeHomeOverride: input.runtimeHomeOverride,
      signal: input.signal,
    })
    return res.data
  }

  async detectScenesPySceneDetect(input: {
    videoPath: string
    projectId: string
    runId?: string
    threshold?: number
    adaptive?: boolean
    minSceneLenFrames?: number
    runtimeHomeOverride?: string | null
    signal?: AbortSignal
  }): Promise<PySceneDetectResult> {
    const resolvedVideo = path.resolve(input.videoPath)
    const res = await this.runVisionOp<PySceneDetectResult>({
      op: 'detect_scenes_pyscenedetect',
      payload: {
        videoPath: resolvedVideo,
        threshold: input.threshold ?? 27.0,
        adaptive: Boolean(input.adaptive),
        minSceneLenFrames: input.minSceneLenFrames ?? 12,
      },
      projectId: input.projectId,
      runId: input.runId,
      inputPaths: [resolvedVideo],
      runtimeHomeOverride: input.runtimeHomeOverride,
      signal: input.signal,
    })
    return res.data
  }

  async trackSubjectOpenCv(input: {
    videoPath: string
    projectId: string
    runId?: string
    maxFrames?: number
    stride?: number
    initialRoi?: { x: number; y: number; w: number; h: number } | null
    runtimeHomeOverride?: string | null
    signal?: AbortSignal
  }): Promise<SubjectTrackingResult> {
    const resolvedVideo = path.resolve(input.videoPath)
    const res = await this.runVisionOp<SubjectTrackingResult>({
      op: 'track_subject_opencv',
      payload: {
        videoPath: resolvedVideo,
        maxFrames: input.maxFrames ?? 180,
        stride: input.stride ?? 2,
        initialRoi: input.initialRoi ?? null,
      },
      projectId: input.projectId,
      runId: input.runId,
      inputPaths: [resolvedVideo],
      runtimeHomeOverride: input.runtimeHomeOverride,
      signal: input.signal,
    })
    return res.data
  }

  async analyzeMusicAdvanced(input: {
    audioPath: string
    projectId: string
    runId?: string
    maxDurationSec?: number | null
    runtimeHomeOverride?: string | null
    signal?: AbortSignal
  }): Promise<AdvancedMusicAnalysisResult> {
    const resolvedAudio = path.resolve(input.audioPath)
    const res = await this.runVisionOp<AdvancedMusicAnalysisResult>({
      op: 'analyze_music_librosa',
      payload: {
        audioPath: resolvedAudio,
        maxDurationSec: input.maxDurationSec ?? null,
      },
      projectId: input.projectId,
      runId: input.runId,
      inputPaths: [resolvedAudio],
      runtimeHomeOverride: input.runtimeHomeOverride,
      timeoutMs: 120_000,
      signal: input.signal,
    })
    return res.data
  }
}

export const defaultVisionAndMusicWorkerService = new VisionAndMusicWorkerService()
