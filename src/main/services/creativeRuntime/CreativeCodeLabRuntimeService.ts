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
import {
  findForbiddenAtlasBrandingInCode,
  findForbiddenAtlasBrandingInValue,
  formatAtlasBrandingForbiddenMessage,
} from '../../../shared/editor/brandPolicy'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { MotionCompositionEngine, defaultMotionCompositionEngine } from './MotionCompositionEngine'
import { VisionAndMusicWorkerService, defaultVisionAndMusicWorkerService } from './VisionAndMusicWorkerService'
import { FfmpegCompositionEngine, defaultFfmpegCompositionEngine } from './FfmpegCompositionEngine'
import { resolveProductionCreativeWorkspace, sanitizeRuntimeSegment, writeAtomicJsonFile } from './runtimePaths'
import { runFfmpegResult } from '../audio/ffmpeg'
import { inspectRenderedTitleAlpha, resolveCompositionRole, type CompositionRole, type TitleAlphaQuality } from './titleOverlayQuality'

const SUPPORTED_SANDBOX_ENGINES = new Set<string>([
  'hyperframes_html',
  'gsap_svg_lottie',
  'three_webgl_shader',
])

async function inspectPngSignalStats(filePath: string, extractAlpha = false): Promise<{
  yAvg: number | null
  yMin: number | null
  yMax: number | null
}> {
  try {
    const vf = extractAlpha
      ? 'alphaextract,signalstats,metadata=print:file=-'
      : 'signalstats,metadata=print:file=-'
    const res = await runFfmpegResult(
      ['-hide_banner', '-i', filePath, '-vf', vf, '-f', 'null', '-'],
      { allowNonZero: true, timeoutMs: 12_000, label: 'FFmpeg · Code Lab SignalStats' },
    )
    const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`
    const avgM = combined.match(/lavfi\.signalstats\.YAVG=([0-9.]+)/)
    const minM = combined.match(/lavfi\.signalstats\.YMIN=([0-9.]+)/)
    const maxM = combined.match(/lavfi\.signalstats\.YMAX=([0-9.]+)/)
    return {
      yAvg: avgM ? Number(avgM[1]) : null,
      yMin: minM ? Number(minM[1]) : null,
      yMax: maxM ? Number(maxM[1]) : null,
    }
  } catch {
    return { yAvg: null, yMin: null, yMax: null }
  }
}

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
  compositionRole?: CompositionRole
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
  titleAlphaQuality?: TitleAlphaQuality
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

  resolveNextCompositionVersion(input: {
    compositionId: string
    projectId: string
    runId?: string
    runtimeHomeOverride?: string | null
  }): number {
    const paths = this.runtimeService.ensureLayout(input.runtimeHomeOverride)
    const prodWs = resolveProductionCreativeWorkspace(paths, input.projectId, input.runId || 'default')
    const compsDir = path.join(prodWs, 'compositions')
    if (!fs.existsSync(compsDir)) return 1
    const compSeg = sanitizeRuntimeSegment(input.compositionId, 'comp')
    const prefix = `${compSeg}_v`
    let maxVer = 0
    for (const entry of fs.readdirSync(compsDir)) {
      if (!entry.startsWith(prefix)) continue
      const suffix = entry.slice(prefix.length)
      const parsed = Number.parseInt(suffix, 10)
      if (Number.isFinite(parsed) && String(parsed) === suffix && parsed > maxVer) {
        maxVer = parsed
      }
    }
    return maxVer + 1
  }

  async executeAndInspect(req: CreativeCodeExecutionRequest): Promise<CreativeCodeExecutionResult> {
    if (!SUPPORTED_SANDBOX_ENGINES.has(String(req.engine ?? ''))) {
      return {
        ok: false,
        artifact: null,
        inspection: null,
        error: `CREATIVE_CODE_ENGINE_UNSUPPORTED_OR_BLOCKED: engine "${String(req.engine)}" não é suportada no sandbox isolado (execução arbitrária de scripts Python/Node/shell no host é bloqueada; use hyperframes_html, gsap_svg_lottie ou three_webgl_shader).`,
      }
    }

    const audit = auditSandboxScriptSafety('html_css_svg', req.htmlSource)
    if (!audit.safe) {
      return {
        ok: false,
        artifact: null,
        inspection: null,
        error: `CREATIVE_CODE_LAB_SANDBOX_BLOCKED: ${audit.violations.join(' ')}`,
      }
    }

    const forbiddenInHtml = findForbiddenAtlasBrandingInCode(req.htmlSource, 'html')
    if (forbiddenInHtml) {
      return {
        ok: false,
        artifact: null,
        inspection: null,
        error: formatAtlasBrandingForbiddenMessage(forbiddenInHtml, 'htmlSource'),
      }
    }
    const forbiddenInParams = findForbiddenAtlasBrandingInValue(req.parameters)
    if (forbiddenInParams) {
      return {
        ok: false,
        artifact: null,
        inspection: null,
        error: formatAtlasBrandingForbiddenMessage(forbiddenInParams, 'parameters'),
      }
    }

    const role = resolveCompositionRole({ role: req.compositionRole, title: req.title, compositionId: req.compositionId, transparentBackground: req.transparentBackground })
    if (role === 'title_overlay' && (!req.transparentBackground || req.outputFormat === 'mp4_h264')) {
      return { ok: false, artifact: null, inspection: null, error: 'TITLE_ALPHA_REQUIRED: Título sobre o vídeo precisa de fundo transparente e WebM VP9 alpha, ProRes 4444 ou sequência PNG. Use full_frame apenas para uma cartela de fundo intencional.' }
    }

    const resolvedVersion =
      typeof req.version === 'number' && Number.isInteger(req.version) && req.version >= 1
        ? req.version
        : this.resolveNextCompositionVersion({
            compositionId: req.compositionId,
            projectId: req.projectId,
            runId: req.runId,
            runtimeHomeOverride: req.runtimeHomeOverride,
          })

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
        version: resolvedVersion,
        projectId: req.projectId,
        runId: req.runId,
        artisticRationale: req.artisticRationale,
      },
      { runtimeHomeOverride: req.runtimeHomeOverride },
    )

    // The gate is mandatory even when regular inspection is disabled, and checks the
    // encoded media rather than trusting the transparentBackground flag or a mid-frame PNG.
    const titleAlphaQuality = role === 'title_overlay' ? await inspectRenderedTitleAlpha(artifact) : undefined
    if (titleAlphaQuality && (!titleAlphaQuality.verified || !titleAlphaQuality.clean)) {
      return {
        ok: false, artifact, inspection: null, titleAlphaQuality,
        error: `TITLE_ALPHA_QUALITY_FAILED: ${titleAlphaQuality.reason} Refaça a composição sem preenchimento de fundo, placas grandes, manchas e gradientes de tela; preserve texto, posição e animação, com sombra/glow restrito às letras. Não importe a versão reprovada; renderize outra versão e valide antes de substituir o clipe.`,
      }
    }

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

      // G6 / P12-G6-01: verificação pixel-level honesta via FFmpeg signalstats (jamais aprova tela 100% transparente ou 100% preta!)
      let nonBlankVerified = false
      const inspectTarget = artifact.previewFramePath && fs.existsSync(artifact.previewFramePath)
        ? artifact.previewFramePath
        : artifact.outputPath
      const lumaStats = await inspectPngSignalStats(inspectTarget, false)
      if (meanBrightness === null && lumaStats.yAvg !== null) {
        meanBrightness = lumaStats.yAvg
      }
      if (artifact.fileSizeBytes > 512) {
        if (artifact.hasAlpha) {
          const alphaStats = await inspectPngSignalStats(inspectTarget, true)
          const hasVisibleAlpha = alphaStats.yMax !== null ? alphaStats.yMax > 2 : false
          const hasNonZeroLuma = lumaStats.yMax !== null ? lumaStats.yMax > 2 : (meanBrightness !== null && meanBrightness > 0.5)
          nonBlankVerified = hasVisibleAlpha && hasNonZeroLuma
        } else if (lumaStats.yMax !== null) {
          nonBlankVerified = lumaStats.yMax > 4 || (lumaStats.yMin !== null && lumaStats.yMax - lumaStats.yMin > 2)
        } else {
          nonBlankVerified = meanBrightness !== null && meanBrightness > 0.5
        }
      }

      inspection = {
        probedWidth: probe.width,
        probedHeight: probe.height,
        probedDurationSec: probe.durationSec,
        hasAlpha: probe.hasAlpha || artifact.hasAlpha,
        meanSharpness,
        meanBrightness,
        nonBlankVerified,
      }
    }

    return { ok: true, artifact, inspection, ...(titleAlphaQuality ? { titleAlphaQuality } : {}) }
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
