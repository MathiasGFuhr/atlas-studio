import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CreativeRuntimeService } from './CreativeRuntimeService'
import { resolveCreativeRuntimeHome } from './runtimePaths'
import { CreativeSandboxService } from './CreativeSandboxService'
import { NeuralMediaWorkerService } from './NeuralMediaWorkerService'

const RUNTIME_HOME = resolveCreativeRuntimeHome()
const SOURCE_VIDEO = path.resolve('src/renderer/assets/intro/a-primeira-nota.mp4')
const SOURCE_IMAGE = path.resolve('src/renderer/assets/intro/a-primeira-nota-final.jpg')

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('Fase 5 — Segmentação Temporal, Depth Anything V2 Small (Apache-2.0), Real-ESRGAN e Interpolação com Trava LipSync', () => {
  const runtime = new CreativeRuntimeService({ runtimeHomeOverride: RUNTIME_HOME })
  const sandbox = new CreativeSandboxService(runtime)
  const neural = new NeuralMediaWorkerService(runtime, sandbox)

  let mediaDir = ''
  let isolatedVideo = ''
  let isolatedImage = ''

  beforeAll(() => {
    mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-phase5-media-'))
    isolatedVideo = path.join(mediaDir, 'sample.mp4')
    isolatedImage = path.join(mediaDir, 'sample.jpg')
    fs.copyFileSync(SOURCE_VIDEO, isolatedVideo)
    fs.copyFileSync(SOURCE_IMAGE, isolatedImage)
  })

  afterAll(() => {
    if (mediaDir) fs.rmSync(mediaDir, { recursive: true, force: true })
  })

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  it('gera mapa de profundidade real (Depth Anything V2 Small Apache-2.0) e vídeo de paralaxe 2.5D', async () => {
    const outDir = makeTempDir('atlas-phase5-depth-')
    const depthPath = path.join(outDir, 'depth.png')
    const colorPath = path.join(outDir, 'depth_inferno.png')
    const parallaxPath = path.join(outDir, 'parallax.mp4')

    const res = await neural.estimateDepthAndParallax({
      inputPath: isolatedImage,
      outputDepthPath: depthPath,
      outputColormapPath: colorPath,
      outputParallaxVideoPath: parallaxPath,
      parallaxDurationSec: 0.8,
      parallaxFps: 12,
      projectId: 'test-phase5-depth',
      authorizedReadRoots: [mediaDir],
      authorizedOutputRoots: [outDir],
      runtimeHomeOverride: RUNTIME_HOME,
    })

    expect(res.license).toBe('Apache-2.0')
    expect(fs.existsSync(depthPath)).toBe(true)
    expect(fs.existsSync(colorPath)).toBe(true)
    expect(fs.existsSync(parallaxPath)).toBe(true)
    expect(res.depthStats.std).toBeGreaterThan(0.02)
    expect(res.parallaxFrames).toBeGreaterThanOrEqual(8)
  }, 120_000)

  it('segmenta sujeito com suavização temporal estável e gera máscara de vídeo real', async () => {
    const outDir = makeTempDir('atlas-phase5-seg-')
    const maskPath = path.join(outDir, 'mask.mp4')
    const previewPath = path.join(outDir, 'mask_preview.png')

    const res = await neural.segmentVideo({
      videoPath: isolatedVideo,
      outputMaskPath: maskPath,
      previewMaskFramePath: previewPath,
      maxFrames: 10,
      projectId: 'test-phase5-seg',
      authorizedReadRoots: [mediaDir],
      authorizedOutputRoots: [outDir],
      runtimeHomeOverride: RUNTIME_HOME,
    })

    expect(res.license).toBe('Apache-2.0')
    expect(fs.existsSync(maskPath)).toBe(true)
    expect(fs.existsSync(previewPath)).toBe(true)
    expect(res.framesProcessed).toBe(10)
    expect(res.quality.meanTemporalIoU).toBeGreaterThan(0.5)
  }, 120_000)

  it('restaura/amplia resolução com inspeção de preservação de cor e bloqueia interpolação em performance vocal sem validação LipSync', async () => {
    const outDir = makeTempDir('atlas-phase5-up-')
    const upscaledPath = path.join(outDir, 'upscaled_2x.png')

    const up = await neural.upscaleAndRestore({
      inputPath: isolatedImage,
      outputPath: upscaledPath,
      scale: 2,
      projectId: 'test-phase5-up',
      authorizedReadRoots: [mediaDir],
      authorizedOutputRoots: [outDir],
      runtimeHomeOverride: RUNTIME_HOME,
    })
    expect(fs.existsSync(upscaledPath)).toBe(true)
    expect(up.outputResolution.width).toBe(up.inputResolution.width * 2)
    expect(up.inspection.identityColorPreserved).toBe(true)

    await expect(
      neural.interpolateVideo({
        videoPath: isolatedVideo,
        outputPath: path.join(outDir, 'blocked_vocal.mp4'),
        isVocalPerformance: true,
        lipSyncValidated: false,
        projectId: 'test-phase5-rife',
        runtimeHomeOverride: RUNTIME_HOME,
      }),
    ).rejects.toThrow(/LIPSYNC_INTERPOLATION_GUARD_BLOCKED/)

    const interpPath = path.join(outDir, 'broll_60fps.mp4')
    const interp = await neural.interpolateVideo({
      videoPath: isolatedVideo,
      outputPath: interpPath,
      multiplier: 2,
      slowMotionFactor: 1.0,
      isVocalPerformance: false,
      maxSourceFrames: 8,
      projectId: 'test-phase5-rife',
      authorizedReadRoots: [mediaDir],
      authorizedOutputRoots: [outDir],
      runtimeHomeOverride: RUNTIME_HOME,
    })
    expect(fs.existsSync(interpPath)).toBe(true)
    expect(interp.outputFrames).toBe(15)
    expect(interp.durationDriftSec).toBeLessThan(0.1)
    expect(interp.lipSyncGuardPassed).toBe(true)
  }, 120_000)
})
