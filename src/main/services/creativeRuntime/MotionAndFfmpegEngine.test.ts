import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildParametricColorGradeFilter,
  buildStructuredFfmpegArgs,
  FfmpegCompositionEngine,
} from './FfmpegCompositionEngine'
import { CreativeRuntimeService } from './CreativeRuntimeService'
import { MotionCompositionEngine } from './MotionCompositionEngine'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    } catch {
      /* Windows Chromium/FFmpeg handle release race in temp cleanup */
    }
  }
})

describe('Fase 3 — HyperFrames/GSAP/Three.js Motion Renderer e FFmpeg Structured Composition', () => {
  it('compila contratos estruturados FFmpeg com libvpx-vp9 antes de -i para alpha e composição atrás do sujeito', () => {
    const overlay = buildStructuredFfmpegArgs({
      kind: 'alpha_overlay',
      baseVideoPath: 'D:\\base.mp4',
      overlayPath: 'D:\\title.webm',
      overlayIsWebmVp9Alpha: true,
      outputPath: 'D:\\out.mp4',
      startSec: 1.5,
      endSec: 5.5,
      width: 1280,
      height: 720,
      fps: 30,
    })
    const vp9Idx = overlay.args.indexOf('libvpx-vp9')
    const secondInputIdx = overlay.args.lastIndexOf('-i')
    expect(vp9Idx).toBeGreaterThan(-1)
    expect(vp9Idx).toBeLessThan(secondInputIdx)

    const behind = buildStructuredFfmpegArgs({
      kind: 'behind_subject_composite',
      baseVideoPath: 'D:\\singer.mp4',
      subjectMaskVideoPath: 'D:\\mask.mp4',
      midgroundOverlayPath: 'D:\\text.webm',
      midgroundIsWebmVp9Alpha: true,
      outputPath: 'D:\\behind.mp4',
      width: 1280,
      height: 720,
      fps: 30,
    })
    expect(behind.args.join(' ')).toContain('alphamerge')
    expect(behind.args.join(' ')).toContain('[bg_plus_text][fg_cutout]overlay')

    const gradeVf = buildParametricColorGradeFilter({
      exposure: 0.25,
      contrast: 1.15,
      saturation: 0.9,
      temperatureKelvin: 5400,
      shadowsRgb: { r: -0.05, g: 0.0, b: 0.08 },
    })
    expect(gradeVf).toContain('eq=contrast=1.150:saturation=0.900')
    expect(gradeVf).toContain('exposure=exposure=0.250')
    expect(gradeVf).toContain('colortemperature=temperature=5400')
    expect(gradeVf).toContain('colorbalance=')
  })

  it('renderiza composição real HyperFrames/HTML/SVG com transparência WebM VP9 alpha e valida editabilidade + probe técnico', async () => {
    const runtimeHome = makeTempDir('atlas-motion-rt-')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const ffmpeg = new FfmpegCompositionEngine(runtime)
    const motion = new MotionCompositionEngine(runtime, ffmpeg)

    const htmlSource = `
      <svg id="scene" width="640" height="360" viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg">
        <rect id="bar" x="40" y="250" width="0" height="6" fill="#d9a54a" rx="3" />
        <text id="headline" x="40" y="220" font-family="Georgia, serif" font-size="48" fill="#f7f3eb" opacity="0"></text>
      </svg>
      <script>
        const headline = document.getElementById('headline');
        const bar = document.getElementById('bar');
        headline.textContent = window.__ATLAS_PARAMS__.title || 'ATLAS';
        window.__ATLAS_SEEK__ = function(frame, t, p) {
          headline.setAttribute('opacity', String(Math.min(1, p * 2)));
          headline.setAttribute('y', String(240 - p * 30));
          bar.setAttribute('width', String(Math.round(p * 420)));
        };
      </script>
    `

    const artifact = await motion.renderComposition(
      {
        compositionId: 'test-alpha-title',
        engine: 'hyperframes_html',
        title: 'Título Teste Alpha',
        width: 640,
        height: 360,
        fps: 10,
        durationSec: 0.5,
        transparentBackground: true,
        outputFormat: 'webm_vp9_alpha',
        htmlSource,
        parameters: { title: 'ATLAS CREATIVE' },
        version: 1,
        projectId: 'proj-test-motion',
        runId: 'run-test',
      },
      { runtimeHomeOverride: runtimeHome },
    )

    expect(fs.existsSync(artifact.outputPath)).toBe(true)
    expect(fs.existsSync(artifact.htmlPath)).toBe(true)
    expect(fs.existsSync(artifact.parametersPath)).toBe(true)
    expect(fs.existsSync(artifact.manifestPath)).toBe(true)
    expect(artifact.previewFramePath && fs.existsSync(artifact.previewFramePath)).toBe(true)
    expect(artifact.hasAlpha).toBe(true)
    expect(artifact.frameCount).toBe(5)
    expect(artifact.fileSizeBytes).toBeGreaterThan(500)

    const probe = await ffmpeg.probeMedia(artifact.outputPath)
    expect(probe.width).toBe(640)
    expect(probe.height).toBe(360)
    expect(probe.durationSec).toBeGreaterThan(0.3)
  }, 45_000)
})
