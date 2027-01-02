/**
 * Fase 7 — Blender Headless 3D VFX Adapter (Seção 8).
 *
 * - Integração opcional em modo headless (`blender --background --factory-startup --python <script.py>`).
 * - Nunca exige abertura manual do Blender.
 * - Preserva obrigatoriamente o arquivo `.blend` editável junto à cena renderizada.
 * - Avalia necessidade artística real (usa Three.js/WebGL quando Blender não é necessário ou ausente).
 * - Executa o ciclo completo: criar projeto -> configurar cena -> prévia -> inspeção -> correção -> render final.
 */

import fs from 'node:fs'
import path from 'node:path'
import { auditSandboxScriptSafety } from '../../../shared/creativeRuntime/sandboxAndDeps'
import {
  findForbiddenAtlasBrandingInCode,
  findForbiddenAtlasVideoBranding,
  formatAtlasBrandingForbiddenMessage,
} from '../../../shared/editor/brandPolicy'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { CreativeSandboxService, defaultCreativeSandboxService } from './CreativeSandboxService'
import { resolveProductionCreativeWorkspace, sanitizeRuntimeSegment, writeAtomicJsonFile } from './runtimePaths'

export type BlenderSceneArchetype =
  | '3d_extruded_title'
  | 'virtual_stage_set'
  | 'volumetric_particles'
  | 'architectural_camera_flythrough'
  | 'custom_python_script'

export interface BlenderSceneRequest {
  sceneId: string
  projectId: string
  runId?: string
  archetype: BlenderSceneArchetype
  titleText?: string
  subtitleText?: string
  width: number
  height: number
  fps: number
  durationSec: number
  renderEngine?: 'BLENDER_EEVEE_NEXT' | 'BLENDER_EEVEE' | 'CYCLES'
  previewOnly?: boolean
  transparentBackground?: boolean
  accentColorRgb?: [number, number, number]
  customBpyScript?: string | null
  artisticRationale: string
  runtimeHomeOverride?: string | null
}

export interface BlenderArtisticAssessment {
  recommendedEngine: 'blender_headless' | 'three_webgl_shaders' | 'hyperframes_html'
  blenderInstalled: boolean
  blenderPath: string | null
  artisticJustificationValid: boolean
  reason: string
}

export interface BlenderRenderResult {
  ok: boolean
  status: 'rendered' | 'blender_not_installed_fallback_recommended' | 'sandbox_rejected' | 'failed'
  projectDir: string
  blendFilePath: string
  scriptPath: string
  manifestPath: string
  outputFramesDir: string
  outputVideoPath: string | null
  previewFramePath: string | null
  editableBlendPreserved: boolean
  fallbackEngineSuggested: 'three_webgl_shaders' | null
  elapsedMs: number
  error?: string
}

/**
 * Gera script Python `bpy` determinístico e seguro (sem subprocessos/rede) para Blender Headless,
 * salvando o `.blend` editável antes de renderizar prévia ou sequência final.
 */
export function buildSafeBlenderPythonScript(input: {
  req: BlenderSceneRequest
  blendFilePath: string
  framesOutputPrefix: string
}): string {
  const { req, blendFilePath, framesOutputPrefix } = input
  if (req.archetype === 'custom_python_script' && req.customBpyScript?.trim()) {
    return req.customBpyScript
  }

  const totalFrames = Math.max(1, Math.round(req.durationSec * req.fps))
  const scalePct = req.previewOnly ? 50 : 100
  const samples = req.previewOnly ? 16 : 48
  const accent = req.accentColorRgb ?? [0.85, 0.65, 0.29]
  const titleText = JSON.stringify(req.titleText || 'TÍTULO')
  const subtitleText = JSON.stringify(req.subtitleText || '')
  const blendEscaped = JSON.stringify(path.resolve(blendFilePath))
  const framesEscaped = JSON.stringify(path.resolve(framesOutputPrefix))

  return `# Atlas Studio Creative Runtime — Blender Headless 3D Script
import math
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.resolution_x = ${Math.round(req.width)}
scene.render.resolution_y = ${Math.round(req.height)}
scene.render.resolution_percentage = ${scalePct}
scene.render.fps = ${Math.round(req.fps)}
scene.frame_start = 1
scene.frame_end = ${totalFrames}
scene.render.film_transparent = ${req.transparentBackground ? 'True' : 'False'}
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = '${req.transparentBackground ? 'RGBA' : 'RGB'}'
scene.render.filepath = ${framesEscaped}

try:
    scene.render.engine = '${req.renderEngine || 'BLENDER_EEVEE_NEXT'}'
except Exception:
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = ${samples}

# Fundo escuro cinematográfico
world = bpy.data.worlds.new("AtlasWorld")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
if bg:
    bg.inputs[0].default_value = (0.015, 0.017, 0.022, 1.0)
    bg.inputs[1].default_value = 0.6

# Câmera com movimento cinematográfico suave (dolly-in)
cam_data = bpy.data.cameras.new("AtlasCamera")
cam_data.lens = 50.0
cam_obj = bpy.data.objects.new("AtlasCamera", cam_data)
scene.collection.objects.link(cam_obj)
scene.camera = cam_obj
cam_obj.location = (0.0, -7.5, 0.35)
cam_obj.rotation_euler = (math.radians(88), 0.0, 0.0)
cam_obj.keyframe_insert(data_path="location", frame=1)
cam_obj.location = (0.0, -6.1, 0.25)
cam_obj.keyframe_insert(data_path="location", frame=${totalFrames})

# Iluminação 3 pontos cinematográfica
def add_light(name, kind, loc, energy, color):
    ldata = bpy.data.lights.new(name, type=kind)
    ldata.energy = energy
    ldata.color = color
    lobj = bpy.data.objects.new(name, ldata)
    lobj.location = loc
    scene.collection.objects.link(lobj)
    return lobj

add_light("KeyLight", "AREA", (3.5, -4.5, 3.0), 420.0, (${accent[0]}, ${accent[1]}, ${accent[2]}))
add_light("RimLight", "AREA", (-3.8, 2.5, 2.5), 320.0, (0.55, 0.72, 1.0))
add_light("FillLight", "POINT", (0.0, -5.0, -1.5), 90.0, (0.95, 0.92, 0.88))

# Tipografia 3D extrudada com material metálico/editorial
font_curve = bpy.data.curves.new(type="FONT", name="TitleCurve")
font_curve.body = ${titleText}
font_curve.align_x = 'CENTER'
font_curve.align_y = 'CENTER'
font_curve.extrude = 0.12
font_curve.bevel_depth = 0.018
title_obj = bpy.data.objects.new("Title3D", font_curve)
scene.collection.objects.link(title_obj)
title_obj.rotation_euler = (math.radians(90), 0.0, 0.0)

mat = bpy.data.materials.new("AtlasGoldMaterial")
mat.use_nodes = True
bsdf = mat.node_tree.nodes.get("Principled BSDF")
if bsdf:
    bsdf.inputs["Base Color"].default_value = (${accent[0]}, ${accent[1]}, ${accent[2]}, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.78
    bsdf.inputs["Roughness"].default_value = 0.28
title_obj.data.materials.append(mat)

if ${subtitleText}:
    sub_curve = bpy.data.curves.new(type="FONT", name="SubtitleCurve")
    sub_curve.body = ${subtitleText}
    sub_curve.align_x = 'CENTER'
    sub_curve.size = 0.36
    sub_curve.extrude = 0.04
    sub_obj = bpy.data.objects.new("Subtitle3D", sub_curve)
    sub_obj.location = (0.0, 0.0, -0.85)
    sub_obj.rotation_euler = (math.radians(90), 0.0, 0.0)
    scene.collection.objects.link(sub_obj)
    sub_obj.data.materials.append(mat)

# Preserva o arquivo .blend editável antes da renderização
bpy.ops.wm.save_as_mainfile(filepath=${blendEscaped})
bpy.ops.render.render(animation=True)
`
}

export class BlenderHeadlessService {
  constructor(
    private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService,
    private readonly sandboxService: CreativeSandboxService = defaultCreativeSandboxService,
  ) {}

  assessArtisticNecessity(req: {
    archetype: BlenderSceneArchetype
    requiresVolumetricsOrComplexMesh: boolean
    runtimeHomeOverride?: string | null
  }): BlenderArtisticAssessment {
    const snap = this.runtimeService.getSnapshot({ runtimeHomeOverride: req.runtimeHomeOverride })
    const blenderInstalled = snap.hardware.blenderAvailable
    const blenderPath = snap.hardware.blenderPath

    if (!req.requiresVolumetricsOrComplexMesh && req.archetype === 'volumetric_particles') {
      return {
        recommendedEngine: 'three_webgl_shaders',
        blenderInstalled,
        blenderPath,
        artisticJustificationValid: false,
        reason: 'Partículas 3D leves podem ser renderizadas mais rapidamente via Three.js/WebGL sem overhead do Blender.',
      }
    }

    if (!blenderInstalled) {
      return {
        recommendedEngine: 'three_webgl_shaders',
        blenderInstalled: false,
        blenderPath: null,
        artisticJustificationValid: true,
        reason: 'Blender não instalado neste ambiente; usar Three.js/WebGL como alternativa local imediata ou instalar Blender portátil em tools/blender.',
      }
    }

    return {
      recommendedEngine: 'blender_headless',
      blenderInstalled: true,
      blenderPath,
      artisticJustificationValid: true,
      reason: `Blender headless disponível em ${blenderPath} e artisticamente justificado para ${req.archetype}.`,
    }
  }

  /**
   * Prepara projeto Blender editável (`.blend` + `scene.py` + manifesto) e renderiza em modo headless
   * quando o executável Blender estiver instalado. Quando ausente, preserva o projeto e devolve
   * diagnóstico honesto sugerindo Three.js sem simular renderização falsa.
   */
  async prepareAndRenderScene(req: BlenderSceneRequest): Promise<BlenderRenderResult> {
    const startedAt = Date.now()
    const paths = this.runtimeService.ensureLayout(req.runtimeHomeOverride)
    const prodWs = resolveProductionCreativeWorkspace(paths, req.projectId, req.runId || 'default')
    const sceneSeg = sanitizeRuntimeSegment(req.sceneId, 'blender_scene')
    const projectDir = path.join(prodWs, 'blender', sceneSeg)
    const outputFramesDir = path.join(projectDir, 'frames')
    fs.mkdirSync(outputFramesDir, { recursive: true })

    const blendFilePath = path.join(projectDir, `${sceneSeg}.blend`)
    const scriptPath = path.join(projectDir, 'scene.py')
    const manifestPath = path.join(projectDir, 'blender.manifest.json')

    const forbiddenBrand =
      findForbiddenAtlasVideoBranding(req.titleText) ??
      findForbiddenAtlasVideoBranding(req.subtitleText) ??
      (req.customBpyScript ? findForbiddenAtlasBrandingInCode(req.customBpyScript, 'python') : null)
    if (forbiddenBrand) {
      return {
        ok: false,
        status: 'sandbox_rejected',
        projectDir,
        blendFilePath,
        scriptPath,
        manifestPath,
        outputFramesDir,
        outputVideoPath: null,
        previewFramePath: null,
        editableBlendPreserved: false,
        fallbackEngineSuggested: null,
        elapsedMs: Date.now() - startedAt,
        error: formatAtlasBrandingForbiddenMessage(forbiddenBrand, 'render_blender_scene'),
      }
    }

    const scriptContent = buildSafeBlenderPythonScript({
      req,
      blendFilePath,
      framesOutputPrefix: path.join(outputFramesDir, 'frame_'),
    })

    const audit = auditSandboxScriptSafety('blender_python', scriptContent)
    if (!audit.safe) {
      return {
        ok: false,
        status: 'sandbox_rejected',
        projectDir,
        blendFilePath,
        scriptPath,
        manifestPath,
        outputFramesDir,
        outputVideoPath: null,
        previewFramePath: null,
        editableBlendPreserved: false,
        fallbackEngineSuggested: null,
        elapsedMs: Date.now() - startedAt,
        error: `Script Blender bloqueado pelo Creative Sandbox: ${audit.violations.join(' ')}`,
      }
    }

    fs.writeFileSync(scriptPath, scriptContent, 'utf8')
    writeAtomicJsonFile(manifestPath, {
      schemaVersion: 1,
      sceneId: req.sceneId,
      archetype: req.archetype,
      artisticRationale: req.artisticRationale,
      width: req.width,
      height: req.height,
      fps: req.fps,
      durationSec: req.durationSec,
      previewOnly: Boolean(req.previewOnly),
      blendFilePath,
      scriptPath,
      preparedAt: new Date().toISOString(),
    })

    const snap = this.runtimeService.getSnapshot({ runtimeHomeOverride: req.runtimeHomeOverride })
    const blenderBin = snap.hardware.blenderPath
    if (!blenderBin || !fs.existsSync(blenderBin)) {
      return {
        ok: false,
        status: 'blender_not_installed_fallback_recommended',
        projectDir,
        blendFilePath,
        scriptPath,
        manifestPath,
        outputFramesDir,
        outputVideoPath: null,
        previewFramePath: null,
        editableBlendPreserved: false,
        fallbackEngineSuggested: 'three_webgl_shaders',
        elapsedMs: Date.now() - startedAt,
        error: 'Blender não está instalado neste host. Script validado e preservado; utilize Three.js/WebGL para renderização 3D local imediata.',
      }
    }

    const policy = this.sandboxService.createProductionSandbox({
      projectId: req.projectId,
      runId: req.runId,
      authorizedOutputRoots: [projectDir],
      allowNetwork: false,
      maxExecutionMs: 300_000,
      runtimeHomeOverride: req.runtimeHomeOverride,
    })

    const res = await this.sandboxService.runSandboxedWorker({
      command: blenderBin,
      args: ['--background', '--factory-startup', '--python-exit-code', '1', '--python', scriptPath],
      policy,
      inputPaths: [scriptPath],
      outputPaths: [blendFilePath, outputFramesDir],
      label: `Blender Headless · ${req.sceneId}`,
      category: 'system',
      timeoutMs: 300_000,
    })

    if (!res.ok) {
      return {
        ok: false,
        status: 'failed',
        projectDir,
        blendFilePath,
        scriptPath,
        manifestPath,
        outputFramesDir,
        outputVideoPath: null,
        previewFramePath: null,
        editableBlendPreserved: fs.existsSync(blendFilePath),
        fallbackEngineSuggested: 'three_webgl_shaders',
        elapsedMs: Date.now() - startedAt,
        error: res.blockedReason || res.stderr.slice(-600) || `Blender encerrou com código ${res.code}`,
      }
    }

    const renderedPngs = fs
      .readdirSync(outputFramesDir)
      .filter((f) => f.toLowerCase().endsWith('.png'))
      .sort()
    const previewFramePath = renderedPngs.length > 0 ? path.join(outputFramesDir, renderedPngs[Math.floor(renderedPngs.length / 2)]!) : null

    return {
      ok: true,
      status: 'rendered',
      projectDir,
      blendFilePath,
      scriptPath,
      manifestPath,
      outputFramesDir,
      outputVideoPath: null,
      previewFramePath,
      editableBlendPreserved: fs.existsSync(blendFilePath),
      fallbackEngineSuggested: null,
      elapsedMs: Date.now() - startedAt,
    }
  }
}

export const defaultBlenderHeadlessService = new BlenderHeadlessService()
