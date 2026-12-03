/**
 * Fase 9 — Creative Code Lab Runtime Service (Seção 23).
 *
 * Permite que a IA escreva código específico para resolver desafios cinematográficos
 * (HTML/CSS/SVG/GSAP/Lottie, Three.js/WebGL/GLSL, Python OpenCV/Neural, Blender Python,
 * FFmpeg Structured DSL), renderize prévias, inspecione o resultado real, corrija e salve
 * receitas bem-sucedidas como recursos reutilizáveis (jamais como templates obrigatórios!).
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  CompositionEngineKind,
  CompositionOutputFormat,
  LocalFontInjection,
  RenderedCompositionArtifact,
} from '../../../shared/creativeRuntime/motionAndComposition'
import { auditSandboxScriptSafety } from '../../../shared/creativeRuntime/sandboxAndDeps'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { MotionCompositionEngine, defaultMotionCompositionEngine } from './MotionCompositionEngine'
import { VisionAndMusicWorkerService, defaultVisionAndMusicWorkerService } from './VisionAndMusicWorkerService'
import { FfmpegCompositionEngine, defaultFfmpegCompositionEngine } from './FfmpegCompositionEngine'
import { writeAtomicJsonFile } from './runtimePaths'

export interface ReusableCreativeRecipe {
  recipeId: string
  name: string
  engine: CompositionEngineKind
  tags: string[]
  description: string
  htmlSource: string
  defaultParameters: Record<string, string | number | boolean>
  injectLibraries: Array<'gsap' | 'three' | 'lottie'>
  transparentBackground: boolean
  /** Invariante da Seção 23: nunca transforma receita salva em template obrigatório. */
  mandatory: false
  autoApplyToFutureProductions: false
  createdAt: string
  originProjectId: string
}

export interface CreativeCodeExecutionRequest {
  compositionId: string
  projectId: string
  runId?: string
  engine: CompositionEngineKind
  title: string
  width: number
  height: number
  fps: number
  durationSec: number
  transparentBackground: boolean
  outputFormat: CompositionOutputFormat
  htmlSource: string
  parameters: Record<string, string | number | boolean>
  fonts?: LocalFontInjection[]
  injectLibraries?: Array<'gsap' | 'three' | 'lottie'>
  audioFeaturesJsonPath?: string | null
  version?: number
  previewOnly?: boolean
  inspectAfterRender?: boolean
  artisticRationale?: string
  runtimeHomeOverride?: string | null
}

export interface CreativeCodeExecutionResult {
  ok: boolean
  artifact: RenderedCompositionArtifact | null
  inspection: {
    probedWidth: number
    probedHeight: number
    probedDurationSec: number
    hasAlpha: boolean
    meanSharpness: number | null
    meanBrightness: number | null
    nonBlankVerified: boolean
  } | null
  error?: string
}

export class CreativeCodeLabRuntimeService {
  constructor(
    private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService,
    private readonly motionEngine: MotionCompositionEngine = defaultMotionCompositionEngine,
    private readonly ffmpegEngine: FfmpegCompositionEngine = defaultFfmpegCompositionEngine,
    private readonly visionWorker: VisionAndMusicWorkerService = defaultVisionAndMusicWorkerService,
  ) {}

  private recipesFilePath(runtimeHomeOverride?: string | null): string {
    const paths = this.runtimeService.ensureLayout(runtimeHomeOverride)
    return path.join(paths.registryDir, 'reusable-creative-recipes.json')
  }

  async executeAndInspect(req: CreativeCodeExecutionRequest): Promise<CreativeCodeExecutionResult> {
    const audit = auditSandboxScriptSafety('html_css_svg', req.htmlSource)
    if (!audit.safe) {
      return {
        ok: false,
        artifact: null,
        inspection: null,
        error: `CREATIVE_CODE_LAB_SANDBOX_BLOCKED: ${audit.violations.join(' ')}`,
      }
    }

    const scale = req.previewOnly ? 0.5 : 1
    const renderWidth = Math.max(320, Math.round((req.width * scale) / 2) * 2)
    const renderHeight = Math.max(180, Math.round((req.height * scale) / 2) * 2)
    const renderFps = req.previewOnly ? Math.min(req.fps, 15) : req.fps

    const artifact = await this.motionEngine.renderComposition(
      {
        compositionId: req.compositionId,
        engine: req.engine,
        title: req.title,
        width: renderWidth,
        height: renderHeight,
        fps: renderFps,
        durationSec: req.durationSec,
        transparentBackground: req.transparentBackground,
        outputFormat: req.outputFormat,
        htmlSource: req.htmlSource,
        parameters: req.parameters,
        fonts: req.fonts,
        injectLibraries: req.injectLibraries,
        audioFeaturesJsonPath: req.audioFeaturesJsonPath,
        version: req.version ?? 1,
        projectId: req.projectId,
        runId: req.runId,
        artisticRationale: req.artisticRationale,
      },
      { runtimeHomeOverride: req.runtimeHomeOverride },
    )

    let inspection: CreativeCodeExecutionResult['inspection'] = null
    if (req.inspectAfterRender !== false && req.outputFormat !== 'png_sequence') {
      const probe = await this.ffmpegEngine.probeMedia(artifact.outputPath)
      let meanSharpness: number | null = null
      let meanBrightness: number | null = null
      try {
        const cv = await this.visionWorker.inspectVideoOpenCv({
          videoPath: artifact.outputPath,
          projectId: req.projectId,
          runId: req.runId,
          sampleCount: 4,
          runtimeHomeOverride: req.runtimeHomeOverride,
        })
        meanSharpness = cv.summary.meanSharpness
        meanBrightness = cv.summary.meanBrightness
      } catch {
        /* fallback se python-vision ainda não estiver pronto */
      }

      inspection = {
        probedWidth: probe.width,
        probedHeight: probe.height,
        probedDurationSec: probe.durationSec,
        hasAlpha: probe.hasAlpha || artifact.hasAlpha,
        meanSharpness,
        meanBrightness,
        nonBlankVerified: artifact.fileSizeBytes > 512 && (meanBrightness === null || meanBrightness > 0.5 || artifact.hasAlpha),
      }
    }

    return { ok: true, artifact, inspection }
  }

  /**
   * Salva uma composição bem-sucedida como recurso opcional reutilizável (jamais obrigatório).
   */
  saveReusableRecipe(input: {
    name: string
    engine: CompositionEngineKind
    tags: string[]
    description: string
    htmlSource: string
    defaultParameters: Record<string, string | number | boolean>
    injectLibraries?: Array<'gsap' | 'three' | 'lottie'>
    transparentBackground: boolean
    originProjectId: string
    runtimeHomeOverride?: string | null
  }): ReusableCreativeRecipe {
    const audit = auditSandboxScriptSafety('html_css_svg', input.htmlSource)
    if (!audit.safe) {
      throw new Error(`Receita bloqueada pelo sandbox: ${audit.violations.join(' ')}`)
    }
    const existing = this.listReusableRecipes(input.runtimeHomeOverride)
    const recipe: ReusableCreativeRecipe = {
      recipeId: `rcp_${crypto.createHash('sha256').update(`${input.name}:${Date.now()}`).digest('hex').slice(0, 12)}`,
      name: input.name,
      engine: input.engine,
      tags: input.tags,
      description: input.description,
      htmlSource: input.htmlSource,
      defaultParameters: input.defaultParameters,
      injectLibraries: input.injectLibraries ?? [],
      transparentBackground: input.transparentBackground,
      mandatory: false,
      autoApplyToFutureProductions: false,
      createdAt: new Date().toISOString(),
      originProjectId: input.originProjectId,
    }
    writeAtomicJsonFile(this.recipesFilePath(input.runtimeHomeOverride), {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      recipes: [...existing, recipe],
    })
    return recipe
  }

  listReusableRecipes(runtimeHomeOverride?: string | null): ReusableCreativeRecipe[] {
    const file = this.recipesFilePath(runtimeHomeOverride)
    if (!fs.existsSync(file)) return []
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { recipes?: ReusableCreativeRecipe[] }
      return Array.isArray(parsed.recipes) ? parsed.recipes : []
    } catch {
      return []
    }
  }
}

export const defaultCreativeCodeLabRuntimeService = new CreativeCodeLabRuntimeService()
