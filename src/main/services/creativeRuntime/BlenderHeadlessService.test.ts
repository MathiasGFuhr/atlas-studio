import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreativeRuntimeService } from './CreativeRuntimeService'
import { CreativeSandboxService } from './CreativeSandboxService'
import { BlenderHeadlessService, buildSafeBlenderPythonScript } from './BlenderHeadlessService'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Fase 7 — Blender Headless 3D Adapter e Fallback Honesto', () => {
  it('gera script Python bpy seguro preservando .blend editável e rejeita código Blender com subprocesso', async () => {
    const runtimeHome = makeTempDir('atlas-phase7-blender-')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const sandbox = new CreativeSandboxService(runtime)
    const blender = new BlenderHeadlessService(runtime, sandbox)

    const script = buildSafeBlenderPythonScript({
      req: {
        sceneId: 'opening-3d',
        projectId: 'proj-3d',
        archetype: '3d_extruded_title',
        titleText: 'O MURO CAIU',
        width: 1280,
        height: 720,
        fps: 24,
        durationSec: 2,
        artisticRationale: 'Abertura 3D com relevo metálico e luz volumétrica',
      },
      blendFilePath: path.join(runtimeHome, 'opening-3d.blend'),
      framesOutputPrefix: path.join(runtimeHome, 'frames', 'frame_'),
    })
    expect(script).toContain('bpy.ops.wm.save_as_mainfile')
    expect(script).toContain('O MURO CAIU')

    // Rejeita script inseguro no sandbox
    const unsafe = await blender.prepareAndRenderScene({
      sceneId: 'malicious-scene',
      projectId: 'proj-3d',
      archetype: 'custom_python_script',
      width: 640,
      height: 360,
      fps: 24,
      durationSec: 1,
      customBpyScript: 'import subprocess\nsubprocess.run(["calc.exe"])',
      artisticRationale: 'teste bloqueio',
      runtimeHomeOverride: runtimeHome,
    })
    expect(unsafe.ok).toBe(false)
    expect(unsafe.status).toBe('sandbox_rejected')

    // Quando Blender não está instalado no host, preserva script e sugere fallback honesto Three.js
    const assessment = blender.assessArtisticNecessity({
      archetype: '3d_extruded_title',
      requiresVolumetricsOrComplexMesh: true,
      runtimeHomeOverride: runtimeHome,
    })
    if (!assessment.blenderInstalled) {
      expect(assessment.recommendedEngine).toBe('three_webgl_shaders')
      const res = await blender.prepareAndRenderScene({
        sceneId: 'opening-3d',
        projectId: 'proj-3d',
        archetype: '3d_extruded_title',
        titleText: 'O MURO CAIU',
        width: 1280,
        height: 720,
        fps: 24,
        durationSec: 2,
        artisticRationale: 'Abertura cinematográfica 3D',
        runtimeHomeOverride: runtimeHome,
      })
      expect(res.ok).toBe(false)
      expect(res.status).toBe('blender_not_installed_fallback_recommended')
      expect(res.fallbackEngineSuggested).toBe('three_webgl_shaders')
      expect(fs.existsSync(res.scriptPath)).toBe(true)
      expect(fs.existsSync(res.manifestPath)).toBe(true)
    }
  })
})
