import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CreativeRuntimeService } from './CreativeRuntimeService'
import { resolveCreativeRuntimeHome } from './runtimePaths'
import { CreativeSandboxService } from './CreativeSandboxService'
import { VisionAndMusicWorkerService } from './VisionAndMusicWorkerService'

const SOURCE_VIDEO = path.resolve('src/renderer/assets/intro/a-primeira-nota.mp4')
const REAL_AUDIO = 'C:\\Projetos\\AtlasStudio-Whisper8-PoC\\corpus\\o-muro-caiu\\master.wav'
const RUNTIME_HOME = resolveCreativeRuntimeHome()

describe('Fase 4 — OpenCV, PySceneDetect e Inteligência Musical Avançada (Worker Python Isolado)', () => {
  const runtime = new CreativeRuntimeService({ runtimeHomeOverride: RUNTIME_HOME })
  const sandbox = new CreativeSandboxService(runtime)
  const worker = new VisionAndMusicWorkerService(runtime, sandbox)

  let isolatedMediaDir = ''
  let isolatedVideoPath = ''

  beforeAll(() => {
    isolatedMediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-phase4-media-'))
    isolatedVideoPath = path.join(isolatedMediaDir, 'sample-intro.mp4')
    fs.copyFileSync(SOURCE_VIDEO, isolatedVideoPath)
  })

  afterAll(() => {
    if (isolatedMediaDir) fs.rmSync(isolatedMediaDir, { recursive: true, force: true })
  })

  it('valida ambiente isolado python-vision com OpenCV, PySceneDetect, ONNXRuntime e Librosa', async () => {
    const probe = await worker.probeEnvironment({ runtimeHomeOverride: RUNTIME_HOME })
    expect(probe.schemaVersion).toBe(1)
    expect(probe.packages.opencv).toBeTruthy()
    expect(probe.packages.scenedetect).toBeTruthy()
    expect(probe.packages.onnxruntime).toBeTruthy()
    expect(probe.packages.librosa).toBeTruthy()
  }, 30_000)

  it('bloqueia acesso direto a arquivos dentro de src/ do Atlas e executa OpenCV, PySceneDetect e Tracking em mídia isolada da produção', async () => {
    await expect(
      worker.inspectVideoOpenCv({
        videoPath: SOURCE_VIDEO,
        projectId: 'test-phase4-vision',
        runtimeHomeOverride: RUNTIME_HOME,
      }),
    ).rejects.toThrow(/CREATIVE_SANDBOX_BLOCKED/)

    const inspect = await worker.inspectVideoOpenCv({
      videoPath: isolatedVideoPath,
      projectId: 'test-phase4-vision',
      runId: 'run-inspect',
      sampleCount: 6,
      runtimeHomeOverride: RUNTIME_HOME,
    })
    expect(inspect.width).toBe(1920)
    expect(inspect.height).toBe(1080)
    expect(inspect.sampledCount).toBeGreaterThanOrEqual(4)
    expect(inspect.summary.meanSharpness).toBeGreaterThan(0)

    const scenes = await worker.detectScenesPySceneDetect({
      videoPath: isolatedVideoPath,
      projectId: 'test-phase4-vision',
      runId: 'run-scenes',
      threshold: 25,
      runtimeHomeOverride: RUNTIME_HOME,
    })
    expect(scenes.engine).toBe('pyscenedetect')
    expect(scenes.sceneCount).toBeGreaterThanOrEqual(1)
    expect(scenes.scenes[0]?.durationSec).toBeGreaterThan(0)

    const tracking = await worker.trackSubjectOpenCv({
      videoPath: isolatedVideoPath,
      projectId: 'test-phase4-vision',
      runId: 'run-track',
      maxFrames: 20,
      stride: 4,
      runtimeHomeOverride: RUNTIME_HOME,
    })
    expect(tracking.trackedFrames).toBeGreaterThanOrEqual(10)
    expect(tracking.stability.meanConfidence).toBeGreaterThan(0.5)
  }, 90_000)

  it('executa análise musical avançada real via Librosa (BPM, downbeats, energia e marcadores artísticos)', async () => {
    if (!fs.existsSync(REAL_AUDIO)) return
    const analysis = await worker.analyzeMusicAdvanced({
      audioPath: REAL_AUDIO,
      projectId: 'test-phase4-music',
      runId: 'run-librosa',
      maxDurationSec: 20,
      runtimeHomeOverride: RUNTIME_HOME,
    })
    expect(analysis.engine).toBe('librosa')
    expect(analysis.bpm).toBeGreaterThan(40)
    expect(analysis.bpm).toBeLessThan(240)
    expect(analysis.beatCount).toBeGreaterThan(8)
    expect(analysis.downbeatsSec.length).toBeGreaterThan(1)
    expect(analysis.energyCurve.length).toBeGreaterThan(15)
    expect(analysis.artisticCutMarkers.length).toBeGreaterThan(1)
    expect(analysis.artisticCutMarkers.length).toBeLessThan(analysis.beatCount)
  }, 150_000)
})
