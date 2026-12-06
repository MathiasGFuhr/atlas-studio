/**
 * Fase 5 — Segmentação Temporal (SAM 2 / U2NetP ONNX Apache-2.0), Depth Anything V2 Small (Apache-2.0),
 * Real-ESRGAN Restauração/Upscaling (BSD-3-Clause) e RIFE/Optical Flow Interpolação com Trava LipSync.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { CreativeSandboxService, defaultCreativeSandboxService } from './CreativeSandboxService'
import { resolveCreativeWorkerScript } from './VisionAndMusicWorkerService'

export interface VideoSegmentationResult {
  engine: string
  license: string
  videoPath: string
  outputMaskPath: string
  previewMaskFramePath: string | null
  width: number
  height: number
  fps: number
  framesProcessed: number
  quality: {
    meanTemporalIoU: number
    minTemporalIoU: number
    meanSubjectCoverage: number
    temporalStable: boolean
  }
}

export interface DepthAndParallaxResult {
  engine: string
  license: string
  inputPath: string
  outputDepthPath: string
  outputColormapPath: string | null
  outputParallaxVideoPath: string | null
  width: number
  height: number
  depthStats: {
    min: number
    max: number
    mean: number
    std: number
    foregroundRatio: number
    backgroundRatio: number
  }
  parallaxFrames: number
}

export interface UpscaleRestoreResult {
  engine: string
  license: string
  inputPath: string
  outputPath: string
  inputResolution: { width: number; height: number }
  outputResolution: { width: number; height: number }
  inspection: {
    meanPixelDelta: number
    sharpnessBefore: number
    sharpnessAfter: number
    identityColorPreserved: boolean
  }
}

export interface FrameInterpolationResult {
  engine: string
  license: string
  videoPath: string
  outputPath: string
  sourceFps: number
  targetFps: number
  sourceFrames: number
  outputFrames: number
  sourceDurationSec: number
  outputDurationSec: number
  durationDriftSec: number
  lipSyncGuardPassed: boolean
}

export class NeuralMediaWorkerService {
  constructor(
    private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService,
    private readonly sandboxService: CreativeSandboxService = defaultCreativeSandboxService,
  ) {}

  private resolvePythonExe(runtimeHomeOverride?: string | null): string {
    const paths = this.runtimeService.getPaths(runtimeHomeOverride)
    const py =
      process.platform === 'win32'
        ? path.join(paths.pythonVisionEnvDir, 'Scripts', 'python.exe')
        : path.join(paths.pythonVisionEnvDir, 'bin', 'python')
    if (!fs.existsSync(py)) {
      throw new Error(`PYTHON_VISION_ENV_MISSING: ${py}`)
    }
    return py
  }

  private findFirstModel(candidates: string[]): string | null {
    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).size > 1024) return path.resolve(c)
    }
    return null
  }

  private async runNeuralOp<T>(input: {
    op: string
    payload: Record<string, unknown>
    projectId: string
    runId?: string
    inputPaths: string[]
    outputPaths: string[]
    authorizedReadRoots?: string[]
    authorizedOutputRoots?: string[]
    runtimeHomeOverride?: string | null
    timeoutMs?: number
    signal?: AbortSignal
  }): Promise<T> {
    const pyExe = this.resolvePythonExe(input.runtimeHomeOverride)
    const workerScript = resolveCreativeWorkerScript('neural_worker.py')
    if (!fs.existsSync(workerScript)) {
      throw new Error(`Worker neural ausente: ${workerScript}`)
    }

    // P00 / G1: NUNCA derivar roots autorizadas a partir de `path.dirname()` de caminhos do chamador.
    // Usa exclusivamente o workspace da produção + modelos do runtime + raízes explícitas fornecidas por código confiável.
    const policy = this.sandboxService.createProductionSandbox({
      projectId: input.projectId,
      runId: input.runId,
      authorizedProjectMediaRoots: input.authorizedReadRoots ?? [],
      authorizedOutputRoots: input.authorizedOutputRoots ?? [],
      allowNetwork: false,
      runtimeHomeOverride: input.runtimeHomeOverride,
    })

    const id = crypto.randomUUID().slice(0, 8)
    const reqFile = path.join(policy.tempDir, `neural_${input.op}_${id}.req.json`)
    const outFile = path.join(policy.tempDir, `neural_${input.op}_${id}.out.json`)
    fs.writeFileSync(reqFile, JSON.stringify({ op: input.op, ...input.payload }, null, 2), 'utf8')

    const res = await this.sandboxService.runSandboxedWorker({
      command: pyExe,
      args: ['-I', workerScript, '--request', reqFile, '--output', outFile],
      policy,
      inputPaths: [...input.inputPaths, reqFile],
      outputPaths: [...input.outputPaths, outFile],
      label: `Creative Neural · ${input.op}`,
      category: 'python',
      timeoutMs: input.timeoutMs ?? 240_000,
      signal: input.signal,
    })

    if (res.blockedReason) {
      throw new Error(`CREATIVE_SANDBOX_BLOCKED: ${res.blockedReason}`)
    }
    if (!fs.existsSync(outFile)) {
      throw new Error(`neural_worker.py (${input.op}) encerrou sem saída (${res.code}): ${res.stderr.slice(-600)}`)
    }
    const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8')) as { ok: boolean; data?: T; error?: string }
    if (!parsed.ok || !parsed.data) {
      throw new Error(parsed.error || `Falha neural em ${input.op}.`)
    }
    return parsed.data
  }

  async segmentVideo(input: {
    videoPath: string
    outputMaskPath: string
    previewMaskFramePath?: string | null
    projectId: string
    runId?: string
    maxFrames?: number
    temporalSmoothAlpha?: number
    authorizedReadRoots?: string[]
    authorizedOutputRoots?: string[]
    runtimeHomeOverride?: string | null
    signal?: AbortSignal
  }): Promise<VideoSegmentationResult> {
    const paths = this.runtimeService.getPaths(input.runtimeHomeOverride)
    const modelPath = this.findFirstModel([
      path.join(paths.modelsDir, 'person-segmentation', 'u2netp.onnx'),
      path.join(paths.modelsDir, 'person-segmentation', 'modnet.onnx'),
    ])
    const inputs = [path.resolve(input.videoPath), ...(modelPath ? [modelPath] : [])]
    const outputs = [
      path.resolve(input.outputMaskPath),
      ...(input.previewMaskFramePath ? [path.resolve(input.previewMaskFramePath)] : []),
    ]
    return this.runNeuralOp<VideoSegmentationResult>({
      op: 'segment_video',
      payload: {
        videoPath: path.resolve(input.videoPath),
        outputMaskPath: path.resolve(input.outputMaskPath),
        previewMaskFramePath: input.previewMaskFramePath ? path.resolve(input.previewMaskFramePath) : null,
        modelPath,
        maxFrames: input.maxFrames ?? 120,
        temporalSmoothAlpha: input.temporalSmoothAlpha ?? 0.72,
      },
      projectId: input.projectId,
      runId: input.runId,
      inputPaths: inputs,
      outputPaths: outputs,
      authorizedReadRoots: input.authorizedReadRoots,
      authorizedOutputRoots: input.authorizedOutputRoots,
      runtimeHomeOverride: input.runtimeHomeOverride,
      signal: input.signal,
    })
  }

  async estimateDepthAndParallax(input: {
    inputPath: string
    outputDepthPath: string
    outputColormapPath?: string | null
    outputParallaxVideoPath?: string | null
    parallaxDurationSec?: number
    parallaxFps?: number
    parallaxStrengthPx?: number
    projectId: string
    runId?: string
    authorizedReadRoots?: string[]
    authorizedOutputRoots?: string[]
    runtimeHomeOverride?: string | null
    signal?: AbortSignal
  }): Promise<DepthAndParallaxResult> {
    const paths = this.runtimeService.getPaths(input.runtimeHomeOverride)
    // Estritamente variante Small (Apache-2.0 comercial)
    const modelPath = this.findFirstModel([
      path.join(paths.modelsDir, 'depth-anything-v2-small', 'model_q4f16.onnx'),
      path.join(paths.modelsDir, 'depth-anything-v2-small', 'model_quantized.onnx'),
      path.join(paths.modelsDir, 'depth-anything-v2-small', 'model.onnx'),
    ])
    const inputs = [path.resolve(input.inputPath), ...(modelPath ? [modelPath] : [])]
    const outputs = [
      path.resolve(input.outputDepthPath),
      ...(input.outputColormapPath ? [path.resolve(input.outputColormapPath)] : []),
      ...(input.outputParallaxVideoPath ? [path.resolve(input.outputParallaxVideoPath)] : []),
    ]
    return this.runNeuralOp<DepthAndParallaxResult>({
      op: 'estimate_depth_and_parallax',
      payload: {
        inputPath: path.resolve(input.inputPath),
        outputDepthPath: path.resolve(input.outputDepthPath),
        outputColormapPath: input.outputColormapPath ? path.resolve(input.outputColormapPath) : null,
        outputParallaxVideoPath: input.outputParallaxVideoPath ? path.resolve(input.outputParallaxVideoPath) : null,
        modelPath,
        parallaxDurationSec: input.parallaxDurationSec ?? 2.5,
        parallaxFps: input.parallaxFps ?? 24,
        parallaxStrengthPx: input.parallaxStrengthPx ?? 22,
      },
      projectId: input.projectId,
      runId: input.runId,
      inputPaths: inputs,
      outputPaths: outputs,
      authorizedReadRoots: input.authorizedReadRoots,
      authorizedOutputRoots: input.authorizedOutputRoots,
      runtimeHomeOverride: input.runtimeHomeOverride,
      signal: input.signal,
    })
  }

  async upscaleAndRestore(input: {
    inputPath: string
    outputPath: string
    scale?: 2 | 4
    projectId: string
    runId?: string
    authorizedReadRoots?: string[]
    authorizedOutputRoots?: string[]
    runtimeHomeOverride?: string | null
    signal?: AbortSignal
  }): Promise<UpscaleRestoreResult> {
    const paths = this.runtimeService.getPaths(input.runtimeHomeOverride)
    const modelPath = this.findFirstModel([
      path.join(paths.modelsDir, 'real-esrgan', 'realesrgan-x2.onnx'),
      path.join(paths.modelsDir, 'real-esrgan', 'realesrgan-x4.onnx'),
    ])
    return this.runNeuralOp<UpscaleRestoreResult>({
      op: 'upscale_and_restore',
      payload: {
        inputPath: path.resolve(input.inputPath),
        outputPath: path.resolve(input.outputPath),
        scale: input.scale ?? 2,
        modelPath,
      },
      projectId: input.projectId,
      runId: input.runId,
      inputPaths: [path.resolve(input.inputPath), ...(modelPath ? [modelPath] : [])],
      outputPaths: [path.resolve(input.outputPath)],
      authorizedReadRoots: input.authorizedReadRoots,
      authorizedOutputRoots: input.authorizedOutputRoots,
      runtimeHomeOverride: input.runtimeHomeOverride,
      signal: input.signal,
    })
  }

  async interpolateVideo(input: {
    videoPath: string
    outputPath: string
    multiplier?: 2 | 3 | 4
    slowMotionFactor?: number
    isVocalPerformance?: boolean
    lipSyncValidated?: boolean
    maxSourceFrames?: number
    projectId: string
    runId?: string
    authorizedReadRoots?: string[]
    authorizedOutputRoots?: string[]
    runtimeHomeOverride?: string | null
    signal?: AbortSignal
  }): Promise<FrameInterpolationResult> {
    if (input.isVocalPerformance && !input.lipSyncValidated) {
      throw new Error(
        'LIPSYNC_INTERPOLATION_GUARD_BLOCKED: Não é permitido aplicar interpolação automática em performances vocais sem validação explícita de sincronização labial.',
      )
    }
    return this.runNeuralOp<FrameInterpolationResult>({
      op: 'interpolate_video',
      payload: {
        videoPath: path.resolve(input.videoPath),
        outputPath: path.resolve(input.outputPath),
        multiplier: input.multiplier ?? 2,
        slowMotionFactor: input.slowMotionFactor ?? 1.0,
        isVocalPerformance: Boolean(input.isVocalPerformance),
        lipSyncValidated: Boolean(input.lipSyncValidated),
        maxSourceFrames: input.maxSourceFrames ?? 60,
      },
      projectId: input.projectId,
      runId: input.runId,
      inputPaths: [path.resolve(input.videoPath)],
      outputPaths: [path.resolve(input.outputPath)],
      authorizedReadRoots: input.authorizedReadRoots,
      authorizedOutputRoots: input.authorizedOutputRoots,
      runtimeHomeOverride: input.runtimeHomeOverride,
      signal: input.signal,
    })
  }
}

export const defaultNeuralMediaWorkerService = new NeuralMediaWorkerService()
