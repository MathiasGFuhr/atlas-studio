/**
 * Remotion React Video Engine Service (Atlas Studio Editor).
 *
 * Compila e renderiza composições React/TSX autorais usando o ambiente isolado
 * `envs/remotion` (`remotion`, `@remotion/bundler`, `@remotion/renderer`,
 * `@remotion/transitions`, `@remotion/shapes`, `@remotion/paths`, `@remotion/noise`,
 * `@remotion/motion-blur`, `@remotion/media-utils`, `@remotion/captions`, etc.)
 * em processo filho Node isolado (sem credenciais, sem acesso à rede externa e com
 * mídias estritamente confinadas ao projeto atual).
 *
 * Preserva 100% do código-fonte (`src/Composition.tsx`, arquivos auxiliares, `inputProps.json`,
 * manifesto e prévias visuais) por versão (`v1`, `v2`...) para reedição pelo usuário ou pela IA.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import {
  auditRemotionTsxSafety,
  REMOTION_RENDER_LIMITS,
  validateRemotionRenderBounds,
  type RemotionAtlasInjectedProps,
  type RemotionCompositionDetail,
  type RemotionCompositionManifest,
  type RemotionCompositionRole,
  type RemotionCompositionSummary,
  type RemotionMediaBinding,
  type RemotionOutputFormat,
  type RemotionRenderRequest,
  type RemotionRenderResult,
  type RemotionStagedMediaInfo,
} from '../../../shared/creativeRuntime/remotion'
import { buildSanitizedChildEnv } from '../../../shared/creativeRuntime/sandboxAndDeps'
import {
  findForbiddenAtlasBrandingInValue,
  formatAtlasBrandingForbiddenMessage,
  isAtlasBrandingForbiddenError,
} from '../../../shared/editor/brandPolicy'
import { editorRepository } from '../../repositories/editorRepository'
import { logger } from '../logging/logger'
import { runFfmpegResult } from '../audio/ffmpeg'
import { localImageThumbUrl, localImageUrl } from '../media/localImageUrl'
import { validateContainedPath } from '../security/networkAndPathGuards'
import {
  CreativeRuntimeService,
  defaultCreativeRuntimeService,
  findRemotionInstall,
  sha256FileSync,
} from './CreativeRuntimeService'
import { FfmpegCompositionEngine, defaultFfmpegCompositionEngine } from './FfmpegCompositionEngine'
import { UniversalAssetBridgeService, defaultUniversalAssetBridgeService } from './UniversalAssetBridgeService'
import { resolveProductionCreativeWorkspace, sanitizeRuntimeSegment, writeAtomicJsonFile } from './runtimePaths'
import { inspectRenderedTitleAlpha, resolveCompositionRole } from './titleOverlayQuality'

const MEDIA_EXT_KIND: Record<string, RemotionStagedMediaInfo['kind']> = {
  '.mp4': 'video',
  '.mov': 'video',
  '.webm': 'video',
  '.mkv': 'video',
  '.m4v': 'video',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.svg': 'image',
  '.wav': 'audio',
  '.mp3': 'audio',
  '.m4a': 'audio',
  '.aac': 'audio',
  '.flac': 'audio',
  '.ogg': 'audio',
}

function linkOrCopyFile(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  if (fs.existsSync(dest)) fs.rmSync(dest, { force: true })
  try {
    fs.linkSync(src, dest)
  } catch {
    fs.copyFileSync(src, dest)
  }
}

function cleanDirBestEffort(dirPath: string): void {
  try {
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    }
  } catch {
    /* limpeza assíncrona de melhor esforço */
  }
}

function killProcessTreeBestEffort(pid: number | undefined): void {
  if (!pid || pid <= 0) return
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        timeout: 4_000,
        windowsHide: true,
        stdio: 'ignore',
      })
    } catch {
      /* processo já encerrado */
    }
  } else {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* ignore */
    }
  }
}

async function inspectImageSignalStats(filePath: string, extractAlpha = false): Promise<{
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
      { allowNonZero: true, timeoutMs: 12_000, label: 'FFmpeg · Remotion SignalStats' },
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

interface StagedFontSpec {
  family: string
  publicRelPath: string
  format: string
  weight: string
  style: string
}

function stageLocalFonts(
  fontsDirs: string[],
  publicFontsDir: string,
): { specs: StagedFontSpec[]; families: string[] } {
  const specs: StagedFontSpec[] = []
  const families = new Set<string>()
  const seenFiles = new Set<string>()

  for (const dir of fontsDirs) {
    if (!dir || !fs.existsSync(dir)) continue
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(ttf|otf|woff2)$/i.test(entry.name)) continue
      const lower = entry.name.toLowerCase()
      if (seenFiles.has(lower)) continue
      seenFiles.add(lower)

      const srcFile = path.join(dir, entry.name)
      const safeFile = sanitizeRuntimeSegment(entry.name, 'font.ttf')
      const destFile = path.join(publicFontsDir, safeFile)
      try {
        linkOrCopyFile(srcFile, destFile)
      } catch {
        continue
      }

      const ext = path.extname(safeFile).toLowerCase()
      const format = ext === '.woff2' ? 'woff2' : ext === '.otf' ? 'opentype' : 'truetype'
      const rawBase = path.basename(entry.name, ext)
      const family = rawBase
        .replace(/-(Regular|Bold|SemiBold|Medium|Light|Variable|Italic|Black|ExtraBold)$/i, '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .trim()
      if (!family) continue
      families.add(family)
      const weight = /bold/i.test(rawBase)
        ? '700'
        : /semibold/i.test(rawBase)
          ? '600'
          : /medium/i.test(rawBase)
            ? '500'
            : /light/i.test(rawBase)
              ? '300'
              : '100 900'
      specs.push({
        family,
        publicRelPath: `atlas-fonts/${safeFile}`,
        format,
        weight,
        style: /italic/i.test(rawBase) ? 'italic' : 'normal',
      })
    }
  }

  return { specs, families: Array.from(families) }
}

function buildRootTsxSource(opts: {
  width: number
  height: number
  fps: number
  frameCount: number
  transparentBackground: boolean
  fontSpecs: StagedFontSpec[]
}): string {
  const fontSpecsJson = JSON.stringify(opts.fontSpecs)
  return `import React from 'react'
import { Composition, staticFile } from 'remotion'
import * as CompMod from './Composition'

type AnyRecord = Record<string, unknown>
const mod = CompMod as AnyRecord

function resolveTargetComponent(): React.ComponentType<AnyRecord> {
  if (typeof mod.default === 'function') return mod.default as React.ComponentType<AnyRecord>
  if (typeof mod.Main === 'function') return mod.Main as React.ComponentType<AnyRecord>
  if (typeof mod.Composition === 'function') return mod.Composition as React.ComponentType<AnyRecord>
  for (const value of Object.values(mod)) {
    if (typeof value === 'function') return value as React.ComponentType<AnyRecord>
  }
  return () => React.createElement('div', null, 'Remotion composition export not found.')
}

const TargetComponent = resolveTargetComponent()
const STAGED_FONTS: Array<{ family: string; publicRelPath: string; format: string; weight: string; style: string }> = ${fontSpecsJson}
const FONT_CSS = STAGED_FONTS.map(
  (f) => \`@font-face { font-family: \${JSON.stringify(f.family)}; src: url("\${staticFile(f.publicRelPath)}") format('\${f.format}'); font-weight: \${f.weight}; font-style: \${f.style}; font-display: block; }\`,
).join('\\n')
const BASE_CSS = ${
    opts.transparentBackground
      ? `'html, body, #root, #__remotion-root { background: transparent !important; margin: 0; padding: 0; }'`
      : `'html, body { margin: 0; padding: 0; background: #000000; }'`
  }

const AtlasWrapper: React.FC<AnyRecord> = (props) => {
  return React.createElement(
    React.Fragment,
    null,
    React.createElement('style', null, BASE_CSS + (FONT_CSS ? '\\n' + FONT_CSS : '')),
    React.createElement(TargetComponent, props),
  )
}

export const RemotionRoot: React.FC = () => {
  return React.createElement(Composition, {
    id: 'AtlasMain',
    component: AtlasWrapper,
    durationInFrames: ${opts.frameCount},
    fps: ${opts.fps},
    width: ${opts.width},
    height: ${opts.height},
    defaultProps: {},
  })
}
`
}

function buildIndexTsSource(): string {
  return `import { registerRoot } from 'remotion'
import { RemotionRoot } from './Root'

registerRoot(RemotionRoot)
`
}

function buildWorkerScriptSource(): string {
  return `import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

async function main() {
  const configPath = process.argv[2]
  if (!configPath) throw new Error('Config path missing for Remotion worker.')
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'))

  const remotionNodeModules = path.join(cfg.remotionEnvDir, 'node_modules')
  const bundlerEntry = pathToFileURL(path.join(remotionNodeModules, '@remotion', 'bundler', 'dist', 'index.js')).href
  const rendererEntry = pathToFileURL(path.join(remotionNodeModules, '@remotion', 'renderer', 'dist', 'index.js')).href

  const { bundle } = await import(bundlerEntry)
  const { selectComposition, renderMedia, renderFrames } = await import(rendererEntry)

  const sendEvent = (ev) => {
    try {
      process.stdout.write('__ATLAS_REMOTION_EVENT__' + JSON.stringify(ev) + '\\n')
    } catch {}
  }

  sendEvent({ stage: 'bundling', percent: 5 })

  const serveUrl = await bundle({
    entryPoint: cfg.entryPoint,
    publicDir: cfg.publicDir,
    outDir: cfg.bundleOutDir,
    onProgress: (p) => {
      sendEvent({ stage: 'bundling', percent: Math.round(5 + Math.min(100, Math.max(0, p)) * 0.2) })
    },
    webpackOverride: (currentConfig) => ({
      ...currentConfig,
      resolve: {
        ...(currentConfig.resolve ?? {}),
        modules: [
          remotionNodeModules,
          ...((currentConfig.resolve && currentConfig.resolve.modules) ? currentConfig.resolve.modules : ['node_modules']),
        ],
      },
      resolveLoader: {
        ...(currentConfig.resolveLoader ?? {}),
        modules: [
          remotionNodeModules,
          ...((currentConfig.resolveLoader && currentConfig.resolveLoader.modules) ? currentConfig.resolveLoader.modules : ['node_modules']),
        ],
      },
    }),
  })

  sendEvent({ stage: 'selecting', percent: 26 })

  const chromiumOptions = {
    enableMultiProcessOnLinux: false,
    gl: cfg.glMode || 'angle',
  }

  const selectOpts = {
    serveUrl,
    id: 'AtlasMain',
    inputProps: cfg.inputProps ?? {},
    chromiumOptions,
    timeoutInMilliseconds: cfg.selectTimeoutMs ?? 45_000,
  }
  if (cfg.browserExecutable) {
    selectOpts.browserExecutable = cfg.browserExecutable
  }

  const composition = await selectComposition(selectOpts)

  sendEvent({ stage: 'rendering', percent: 30 })

  if (cfg.renderMode === 'alpha_png_frames') {
    fs.mkdirSync(cfg.framesDir, { recursive: true })
    let renderedCount = 0
    const totalFrames = Math.max(1, composition.durationInFrames || 1)
    const framesOpts = {
      composition,
      serveUrl,
      outputDir: cfg.framesDir,
      imageFormat: 'png',
      inputProps: cfg.inputProps ?? {},
      chromiumOptions,
      concurrency: cfg.concurrency ?? 2,
      timeoutInMilliseconds: cfg.frameTimeoutMs ?? 45_000,
      logLevel: 'error',
      onStart: () => {},
      onFrameUpdate: () => {
        renderedCount += 1
        const pct = Math.round(30 + Math.min(1, renderedCount / totalFrames) * 55)
        sendEvent({ stage: 'rendering', percent: pct })
      },
    }
    if (cfg.browserExecutable) {
      framesOpts.browserExecutable = cfg.browserExecutable
    }
    const framesResult = await renderFrames(framesOpts)

    const rawFiles = fs
      .readdirSync(cfg.framesDir)
      .filter((f) => f.toLowerCase().endsWith('.png'))
      .sort((a, b) => {
        const ma = a.match(/(\\d+)/)
        const mb = b.match(/(\\d+)/)
        const na = ma ? Number.parseInt(ma[1], 10) : 0
        const nb = mb ? Number.parseInt(mb[1], 10) : 0
        return na - nb
      })
    if (rawFiles.length === 0) {
      throw new Error('renderFrames concluiu sem gerar PNGs em ' + cfg.framesDir + ' (frameCount=' + String(framesResult?.frameCount ?? 0) + ')')
    }
    for (let i = 0; i < rawFiles.length; i += 1) {
      const from = path.join(cfg.framesDir, rawFiles[i])
      const to = path.join(cfg.framesDir, 'frame_' + String(i).padStart(5, '0') + '.png')
      if (from !== to) fs.renameSync(from, to)
    }
    sendEvent({ stage: 'frames_ready', percent: 86, frameCount: rawFiles.length })
    return
  }

  const renderOpts = {
    composition,
    serveUrl,
    codec: cfg.codec,
    imageFormat: cfg.imageFormat,
    outputLocation: cfg.outputPath,
    inputProps: cfg.inputProps ?? {},
    muted: Boolean(cfg.muted),
    overwrite: true,
    chromiumOptions,
    concurrency: cfg.concurrency ?? 2,
    timeoutInMilliseconds: cfg.frameTimeoutMs ?? 45_000,
    logLevel: 'error',
    onProgress: ({ progress }) => {
      const pct = Math.round(30 + Math.min(1, Math.max(0, progress)) * 68)
      sendEvent({ stage: 'rendering', percent: pct })
    },
  }
  if (cfg.pixelFormat) {
    renderOpts.pixelFormat = cfg.pixelFormat
  }
  if (cfg.proResProfile) {
    renderOpts.proResProfile = cfg.proResProfile
  }
  if (cfg.browserExecutable) {
    renderOpts.browserExecutable = cfg.browserExecutable
  }

  await renderMedia(renderOpts)
  sendEvent({ stage: 'done', percent: 100, outputPath: cfg.outputPath })
}

main().catch((err) => {
  const parts = []
  if (err && (err.stack || err.message)) parts.push(String(err.stack || err.message))
  else parts.push(String(err))
  if (err && err.cause) parts.push('CAUSE: ' + String(err.cause.stack || err.cause.message || err.cause))
  process.stderr.write(parts.join('\\n') + '\\n')
  process.exit(1)
})
`
}

export interface RemotionRenderOptions {
  authorizedInputRoots?: string[]
  maxRenderTimeoutMs?: number
  signal?: AbortSignal
  onProgress?: (percent: number, stage: string) => void
}

export class RemotionCompositionEngine {
  constructor(
    private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService,
    private readonly ffmpegEngine: FfmpegCompositionEngine = defaultFfmpegCompositionEngine,
    private readonly assetBridge: UniversalAssetBridgeService = defaultUniversalAssetBridgeService,
  ) {}

  resolveRemotionDir(projectId: string, runId?: string, runtimeHomeOverride?: string | null): string {
    const paths = this.runtimeService.ensureLayout(runtimeHomeOverride)
    const prodWs = resolveProductionCreativeWorkspace(paths, projectId, runId || 'default')
    return path.join(prodWs, 'remotion')
  }

  resolveNextVersion(input: {
    compositionId: string
    projectId: string
    runId?: string
    runtimeHomeOverride?: string | null
  }): number {
    const remotionDir = this.resolveRemotionDir(input.projectId, input.runId, input.runtimeHomeOverride)
    if (!fs.existsSync(remotionDir)) return 1
    const compSeg = sanitizeRuntimeSegment(input.compositionId, 'remotion_comp')
    const prefix = `${compSeg}_v`
    let maxVer = 0
    for (const entry of fs.readdirSync(remotionDir)) {
      if (!entry.startsWith(prefix)) continue
      const suffix = entry.slice(prefix.length)
      const parsed = Number.parseInt(suffix, 10)
      if (Number.isFinite(parsed) && String(parsed) === suffix && parsed > maxVer) {
        maxVer = parsed
      }
    }
    return maxVer + 1
  }

  private collectProjectTimingProps(editorProjectId?: string): Pick<RemotionAtlasInjectedProps, 'captions' | 'beats'> {
    const empty: Pick<RemotionAtlasInjectedProps, 'captions' | 'beats'> = {
      captions: [],
      beats: { bpm: null, beatTimesSec: [], downbeatTimesSec: [], sections: [] },
    }
    if (!editorProjectId) return empty
    try {
      const proj = editorRepository.getProject(editorProjectId)
      if (!proj) return empty
      const captions: Array<{ startSec: number; endSec: number; text: string }> = []
      for (const clip of proj.timeline.clips) {
        if (clip.role === 'text' && clip.text) {
          const text = [clip.text.title, clip.text.subtitle].filter(Boolean).join(' ').trim()
          if (!text) continue
          const dur = Math.max(0.05, clip.outPoint - clip.inPoint)
          captions.push({
            startSec: Number(clip.start.toFixed(3)),
            endSec: Number((clip.start + dur).toFixed(3)),
            text,
          })
        }
      }
      captions.sort((a, b) => a.startSec - b.startSec)

      const rawCuts = [...(proj.timeline.musicalCuts ?? [])].sort((a, b) => a.timeSec - b.timeSec)
      const beatTimesSec = rawCuts
        .filter((c) => c.kind === 'beat_cut')
        .slice(0, 400)
        .map((c) => Number(c.timeSec.toFixed(3)))
      const sectionCuts = rawCuts.filter((c) => c.kind !== 'beat_cut').slice(0, 60)
      const sections = sectionCuts.map((cut, idx) => {
        const nextCut = sectionCuts[idx + 1]
        const endSec = nextCut ? nextCut.timeSec : Math.max(cut.timeSec + 4, proj.duration || cut.timeSec + 4)
        return {
          startSec: Number(cut.timeSec.toFixed(3)),
          endSec: Number(endSec.toFixed(3)),
          label: cut.label || cut.kind || 'section',
        }
      })

      return {
        captions: captions.slice(0, 240),
        beats: {
          bpm: null,
          beatTimesSec,
          downbeatTimesSec: [],
          sections,
        },
      }
    } catch {
      return empty
    }
  }

  private stageMediaBindings(input: {
    bindings: RemotionMediaBinding[]
    editorProjectId?: string
    publicAssetsDir: string
    authorizedInputRoots: string[]
  }): { mediaMap: Record<string, string>; staged: RemotionStagedMediaInfo[] } {
    const mediaMap: Record<string, string> = {}
    const staged: RemotionStagedMediaInfo[] = []
    if (input.bindings.length === 0) return { mediaMap, staged }

    if (input.bindings.length > REMOTION_RENDER_LIMITS.maxMediaBindings) {
      throw new Error(
        `REMOTION_MEDIA_LIMIT_EXCEEDED: máximo de ${REMOTION_RENDER_LIMITS.maxMediaBindings} mídias vinculadas por composição.`,
      )
    }

    const projectAssets = input.editorProjectId
      ? (() => {
          try {
            return editorRepository.listAssets(input.editorProjectId!)
          } catch {
            return []
          }
        })()
      : []
    const assetsById = new Map(projectAssets.map((a) => [a.id, a]))

    for (let i = 0; i < input.bindings.length; i += 1) {
      const binding = input.bindings[i]!
      const safeAlias = sanitizeRuntimeSegment(binding.alias || `media_${i + 1}`, `media_${i + 1}`).replace(/\./g, '_')
      let resolvedFile: string | null = null
      let resolvedAssetId: string | null = null
      let originalName = safeAlias

      if (binding.assetId && binding.assetId.trim()) {
        const asset = assetsById.get(binding.assetId.trim())
        if (!asset) {
          throw new Error(
            `REMOTION_MEDIA_ASSET_NOT_FOUND: assetId "${binding.assetId}" não pertence ao projeto atual do Editor.`,
          )
        }
        if (!asset.sourcePath || !fs.existsSync(asset.sourcePath)) {
          throw new Error(
            `REMOTION_MEDIA_ASSET_MISSING_FILE: arquivo do asset "${asset.name}" (${asset.id}) não existe no disco.`,
          )
        }
        resolvedFile = path.resolve(asset.sourcePath)
        resolvedAssetId = asset.id
        originalName = asset.name || path.basename(resolvedFile)
      } else if (binding.filePath && binding.filePath.trim()) {
        const check = validateContainedPath(binding.filePath.trim(), input.authorizedInputRoots)
        if (!check.allowed || !fs.existsSync(check.resolvedPath)) {
          throw new Error(
            `REMOTION_MEDIA_PATH_BLOCKED: caminho "${binding.filePath}" fora das raízes autorizadas da produção (${check.reason || 'bloqueado'}).`,
          )
        }
        resolvedFile = check.resolvedPath
        originalName = path.basename(resolvedFile)
      } else {
        throw new Error(`REMOTION_MEDIA_BINDING_INVALID: informe assetId ou filePath para o alias "${safeAlias}".`)
      }

      const ext = path.extname(resolvedFile).toLowerCase()
      const kind = MEDIA_EXT_KIND[ext] ?? 'unknown'
      if (kind === 'unknown') {
        throw new Error(`REMOTION_MEDIA_UNSUPPORTED_EXT: extensão "${ext}" não suportada em mediaBindings ("${safeAlias}").`)
      }

      const publicFileName = `${safeAlias}${ext}`
      const destPath = path.join(input.publicAssetsDir, publicFileName)
      linkOrCopyFile(resolvedFile, destPath)

      const publicRelPath = `atlas-assets/${publicFileName}`
      mediaMap[safeAlias] = publicRelPath
      staged.push({
        alias: safeAlias,
        publicRelPath,
        assetId: resolvedAssetId,
        kind,
        originalName,
      })
    }

    return { mediaMap, staged }
  }

  async renderComposition(
    req: RemotionRenderRequest,
    opts: RemotionRenderOptions = {},
  ): Promise<RemotionRenderResult> {
    const startedAt = Date.now()
    const fail = (error: string, extra?: Partial<RemotionRenderResult>): RemotionRenderResult => ({
      ok: false,
      manifest: null,
      inspection: null,
      editorAssetId: null,
      placedClipId: null,
      error,
      ...extra,
    })

    // 1. Auditoria estática estrita do código TSX antes de qualquer escrita/bundling
    const audit = auditRemotionTsxSafety(req.tsxSource, req.extraFiles)
    if (!audit.safe) {
      const joined = audit.violations.join(' ')
      return fail(isAtlasBrandingForbiddenError(joined) ? joined : `REMOTION_SANDBOX_BLOCKED: ${joined}`)
    }
    const forbiddenInProps = findForbiddenAtlasBrandingInValue(req.inputProps)
    if (forbiddenInProps) {
      return fail(formatAtlasBrandingForbiddenMessage(forbiddenInProps, 'inputProps'))
    }

    // 2. Validação de papel e regra de transparência para títulos sobre vídeo
    const role: RemotionCompositionRole = resolveCompositionRole({
      role: req.compositionRole,
      title: req.title,
      compositionId: req.compositionId,
      transparentBackground: req.transparentBackground,
    })
    const transparentBackground =
      typeof req.transparentBackground === 'boolean' ? req.transparentBackground : role === 'title_overlay'
    const outputFormat: RemotionOutputFormat =
      req.outputFormat ?? (transparentBackground ? 'webm_vp9_alpha' : 'mp4_h264')

    if (role === 'title_overlay' && (!transparentBackground || outputFormat === 'mp4_h264')) {
      return fail(
        'TITLE_ALPHA_REQUIRED: Título Remotion sobre o vídeo precisa de transparentBackground=true e outputFormat="webm_vp9_alpha" ou "mov_prores4444". Use compositionRole="full_frame" somente para cartela ou vídeo de fundo intencional.',
      )
    }

    // 3. Limites de resolução, FPS e duração
    const scale = req.previewOnly ? 0.5 : 1
    const targetWidth = Math.max(320, Math.round(((req.width ?? 1920) * scale) / 2) * 2)
    const targetHeight = Math.max(180, Math.round(((req.height ?? 1080) * scale) / 2) * 2)
    const targetFps = req.previewOnly ? Math.min(req.fps ?? 24, 15) : (req.fps ?? 24)
    let bounds: ReturnType<typeof validateRemotionRenderBounds>
    try {
      bounds = validateRemotionRenderBounds({
        width: targetWidth,
        height: targetHeight,
        fps: targetFps,
        durationSec: req.durationSec,
      })
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    }

    // 4. Verifica ambiente isolado Remotion instalado
    const paths = this.runtimeService.ensureLayout(req.runtimeHomeOverride)
    const remotionInstall = findRemotionInstall(paths)
    if (!remotionInstall || !remotionInstall.hasBundler || !remotionInstall.hasRenderer) {
      return fail(
        `REMOTION_RUNTIME_NOT_INSTALLED: Ambiente Remotion isolado não encontrado em ${paths.remotionEnvDir}. Prepare "Remotion React Video Engine" em Configurações → Creative Toolkit ou na aba Remotion do Editor.`,
      )
    }

    const snap = this.runtimeService.getSnapshot({
      runtimeHomeOverride: req.runtimeHomeOverride,
      skipExternalProbes: true,
    })
    const browserExecutable = snap.hardware.chromiumPath && fs.existsSync(snap.hardware.chromiumPath)
      ? snap.hardware.chromiumPath
      : null

    // 5. Versionamento e diretórios isolados da composição
    const runId = req.runId?.trim() || 'default'
    const compSeg = sanitizeRuntimeSegment(req.compositionId, 'remotion_comp')
    const resolvedVersion =
      typeof req.version === 'number' && Number.isInteger(req.version) && req.version >= 1
        ? req.version
        : this.resolveNextVersion({
            compositionId: compSeg,
            projectId: req.projectId,
            runId,
            runtimeHomeOverride: req.runtimeHomeOverride,
          })

    const remotionDir = this.resolveRemotionDir(req.projectId, runId, req.runtimeHomeOverride)
    const sourceProjectDir = path.join(remotionDir, `${compSeg}_v${resolvedVersion}`)
    const srcDir = path.join(sourceProjectDir, 'src')
    const publicDir = path.join(sourceProjectDir, 'public')
    const publicAssetsDir = path.join(publicDir, 'atlas-assets')
    const publicFontsDir = path.join(publicDir, 'atlas-fonts')
    const bundleOutDir = path.join(sourceProjectDir, '.bundle-tmp')
    const workerTmpDir = path.join(sourceProjectDir, '.worker-tmp')
    const alphaFramesDir = path.join(sourceProjectDir, '.alpha-frames-tmp')

    fs.mkdirSync(srcDir, { recursive: true })
    fs.mkdirSync(publicAssetsDir, { recursive: true })
    fs.mkdirSync(publicFontsDir, { recursive: true })
    fs.mkdirSync(workerTmpDir, { recursive: true })

    // 6. Stage autorizado de mídias do projeto e fontes locais offline
    const prodWs = resolveProductionCreativeWorkspace(paths, req.projectId, runId)
    const authorizedInputRoots = [prodWs, ...(opts.authorizedInputRoots ?? [])]

    let stagedMedia: { mediaMap: Record<string, string>; staged: RemotionStagedMediaInfo[] }
    try {
      stagedMedia = this.stageMediaBindings({
        bindings: req.mediaBindings ?? [],
        editorProjectId: req.editorProjectId,
        publicAssetsDir,
        authorizedInputRoots,
      })
    } catch (err) {
      cleanDirBestEffort(publicDir)
      cleanDirBestEffort(workerTmpDir)
      return fail(err instanceof Error ? err.message : String(err))
    }

    const resourcesPath = (process as { resourcesPath?: string }).resourcesPath
    const fontDirs = [
      paths.fontsDir,
      ...(resourcesPath ? [path.join(resourcesPath, 'fonts', 'archivo')] : []),
      path.resolve(process.cwd(), 'src', 'renderer', 'assets', 'fonts', 'archivo'),
    ]
    const stagedFonts = stageLocalFonts(fontDirs, publicFontsDir)

    // 7. Grava fontes TSX e props preservadas para reedição
    const tsxPath = path.join(srcDir, 'Composition.tsx')
    const rootPath = path.join(srcDir, 'Root.tsx')
    const indexPath = path.join(srcDir, 'index.ts')
    const inputPropsPath = path.join(sourceProjectDir, 'inputProps.json')
    const manifestPath = path.join(sourceProjectDir, 'remotion.manifest.json')
    const extraFileNames: string[] = []

    fs.writeFileSync(tsxPath, req.tsxSource, 'utf8')
    if (req.extraFiles && typeof req.extraFiles === 'object') {
      for (const [name, content] of Object.entries(req.extraFiles)) {
        fs.writeFileSync(path.join(srcDir, name), String(content ?? ''), 'utf8')
        extraFileNames.push(name)
      }
    }
    fs.writeFileSync(
      rootPath,
      buildRootTsxSource({
        width: bounds.width,
        height: bounds.height,
        fps: bounds.fps,
        frameCount: bounds.frameCount,
        transparentBackground,
        fontSpecs: stagedFonts.specs,
      }),
      'utf8',
    )
    fs.writeFileSync(indexPath, buildIndexTsSource(), 'utf8')

    const timing =
      req.includeProjectTiming !== false
        ? this.collectProjectTimingProps(req.editorProjectId)
        : { captions: [], beats: { bpm: null, beatTimesSec: [], downbeatTimesSec: [], sections: [] } }

    const atlasProps: RemotionAtlasInjectedProps = {
      meta: {
        compositionId: compSeg,
        title: req.title,
        width: bounds.width,
        height: bounds.height,
        fps: bounds.fps,
        durationSec: Number((bounds.frameCount / bounds.fps).toFixed(3)),
        durationInFrames: bounds.frameCount,
        version: resolvedVersion,
      },
      media: stagedMedia.mediaMap,
      captions: timing.captions,
      beats: timing.beats,
      fonts: stagedFonts.families,
    }

    const userProps = req.inputProps && typeof req.inputProps === 'object' ? req.inputProps : {}
    const mergedInputProps: Record<string, unknown> = {
      ...userProps,
      atlas: atlasProps,
    }
    writeAtomicJsonFile(inputPropsPath, userProps)

    // 8. Configuração de codec, alpha e execução do worker Node isolado
    const ext =
      outputFormat === 'webm_vp9_alpha'
        ? '.webm'
        : outputFormat === 'mov_prores4444'
          ? '.mov'
          : '.mp4'
    const outputPath = path.join(sourceProjectDir, `${compSeg}_v${resolvedVersion}${ext}`)
    const includeAudio =
      typeof req.includeAudio === 'boolean' ? req.includeAudio : !transparentBackground && outputFormat === 'mp4_h264'

    const codecConfig =
      outputFormat === 'webm_vp9_alpha'
        ? { codec: 'vp9', imageFormat: 'png', pixelFormat: 'yuva420p', proresProfile: undefined }
        : outputFormat === 'mov_prores4444'
          ? { codec: 'prores', imageFormat: 'png', pixelFormat: 'yuva444p10le', proresProfile: '4444' }
          : { codec: 'h264', imageFormat: 'jpeg', pixelFormat: 'yuv420p', proresProfile: undefined }

    const workerScriptPath = path.join(workerTmpDir, 'remotion-worker.mjs')
    const workerConfigPath = path.join(workerTmpDir, 'worker-config.json')
    fs.writeFileSync(workerScriptPath, buildWorkerScriptSource(), 'utf8')

    const cpuCount = Math.max(1, os.cpus().length)
    const concurrency = Math.max(1, Math.min(4, Math.floor(cpuCount / 2)))
    const maxRenderTimeoutMs = Math.max(
      15_000,
      Math.min(REMOTION_RENDER_LIMITS.maxRenderTimeoutMs * 2, opts.maxRenderTimeoutMs ?? REMOTION_RENDER_LIMITS.maxRenderTimeoutMs),
    )

    // Para saídas com canal alfa (WebM VP9 Alpha / ProRes 4444), capturamos a sequência PNG RGBA via
    // Remotion `renderFrames` e codificamos com o `ffmpeg-static` validado do Atlas — evitando
    // segfault do `libvpx-vp9` + `yuva420p` no binário FFmpeg embutido do compositor Windows.
    const useAlphaFramesPipeline = outputFormat === 'webm_vp9_alpha' || outputFormat === 'mov_prores4444'

    fs.writeFileSync(
      workerConfigPath,
      JSON.stringify(
        {
          remotionEnvDir: remotionInstall.envDir,
          entryPoint: indexPath,
          publicDir,
          bundleOutDir,
          framesDir: alphaFramesDir,
          renderMode: useAlphaFramesPipeline ? 'alpha_png_frames' : 'render_media',
          outputPath,
          inputProps: mergedInputProps,
          browserExecutable,
          codec: codecConfig.codec,
          imageFormat: codecConfig.imageFormat,
          pixelFormat: codecConfig.pixelFormat,
          proResProfile: codecConfig.proresProfile,
          muted: !includeAudio,
          concurrency,
          glMode: 'angle',
          selectTimeoutMs: 45_000,
          frameTimeoutMs: 45_000,
        },
        null,
        2,
      ),
      'utf8',
    )

    const isElectron = Boolean((process.versions as Record<string, string | undefined>).electron)
    const childEnv = buildSanitizedChildEnv(process.env, {
      tempDir: workerTmpDir,
      allowNetwork: false,
      extraSafeEnv: {
        ...(isElectron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        NODE_PATH: path.join(remotionInstall.envDir, 'node_modules'),
        NO_PROXY: '127.0.0.1,localhost',
        no_proxy: '127.0.0.1,localhost',
        REMOTION_DISABLE_TELEMETRY: '1',
      },
    })

    try {
      await new Promise<void>((resolve, reject) => {
        if (opts.signal?.aborted) {
          reject(new Error('Renderização Remotion cancelada antes de iniciar.'))
          return
        }

        const child = spawn(process.execPath, [workerScriptPath, workerConfigPath], {
          cwd: remotionInstall.envDir,
          env: childEnv,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })

        let stderrBuf = ''
        let stdoutCarry = ''
        let settled = false

        const cleanupListeners = () => {
          clearTimeout(timer)
          if (opts.signal) opts.signal.removeEventListener('abort', onAbort)
        }
        const done = (err?: Error) => {
          if (settled) return
          settled = true
          cleanupListeners()
          if (err) reject(err)
          else resolve()
        }
        const onAbort = () => {
          killProcessTreeBestEffort(child.pid)
          done(new Error('REMOTION_RENDER_CANCELLED: renderização cancelada pelo usuário.'))
        }

        const timer = setTimeout(() => {
          killProcessTreeBestEffort(child.pid)
          done(
            new Error(
              `REMOTION_RENDER_TIMEOUT: renderização Remotion excedeu o limite de ${Math.round(maxRenderTimeoutMs / 1000)}s.`,
            ),
          )
        }, maxRenderTimeoutMs)

        if (opts.signal) opts.signal.addEventListener('abort', onAbort, { once: true })

        child.stdout?.on('data', (chunk: Buffer) => {
          stdoutCarry += chunk.toString('utf8')
          const lines = stdoutCarry.split(/\r?\n/)
          stdoutCarry = lines.pop() ?? ''
          for (const line of lines) {
            const idx = line.indexOf('__ATLAS_REMOTION_EVENT__')
            if (idx < 0) continue
            try {
              const ev = JSON.parse(line.slice(idx + '__ATLAS_REMOTION_EVENT__'.length)) as {
                stage?: string
                percent?: number
              }
              if (typeof ev.percent === 'number' && opts.onProgress) {
                opts.onProgress(ev.percent, ev.stage || 'rendering')
              }
            } catch {
              /* ignora linha não JSON */
            }
          }
        })

        child.stderr?.on('data', (chunk: Buffer) => {
          stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-12_000)
        })

        child.on('error', (err) => {
          done(new Error(`REMOTION_WORKER_SPAWN_FAILED: ${err.message}`))
        })

        child.on('close', (code, signal) => {
          if (
            code === 0 &&
            (useAlphaFramesPipeline
              ? fs.existsSync(path.join(alphaFramesDir, 'frame_00000.png'))
              : fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0)
          ) {
            done()
            return
          }
          const detail = stderrBuf.trim().slice(-1500) || `exit=${code ?? 'null'} signal=${signal ?? 'none'}`
          done(new Error(`REMOTION_RENDER_FAILED: ${detail}`))
        })
      })

      if (useAlphaFramesPipeline) {
        opts.onProgress?.(88, `Codificando ${outputFormat} com canal alfa via FFmpeg`)
        await this.ffmpegEngine.execute({
          kind: 'encode_png_sequence',
          framePatternPath: path.join(alphaFramesDir, 'frame_%05d.png'),
          outputPath,
          fps: bounds.fps,
          outputFormat: outputFormat as 'webm_vp9_alpha' | 'mov_prores4444',
        })
        opts.onProgress?.(100, 'Composição alfa concluída')
      }
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    } finally {
      cleanDirBestEffort(bundleOutDir)
      cleanDirBestEffort(workerTmpDir)
      cleanDirBestEffort(alphaFramesDir)
      cleanDirBestEffort(publicDir)
    }

    // 9. Extrai prévia central + folha de 3 quadros para inspeção visual
    const probe = await this.ffmpegEngine.probeMedia(outputPath)
    const durationActual = probe.durationSec > 0 ? probe.durationSec : bounds.frameCount / bounds.fps
    const previewFramePath = path.join(sourceProjectDir, 'preview_frame.png')
    const previewStripPath = path.join(sourceProjectDir, 'preview_strip.jpg')
    const decoderPrefix = outputFormat === 'webm_vp9_alpha' ? ['-c:v', 'libvpx-vp9'] : []

    const midTime = Math.max(0, Math.min(Math.max(0, durationActual - 0.04), durationActual * 0.5))
    await runFfmpegResult(
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        ...decoderPrefix,
        '-ss',
        midTime.toFixed(3),
        '-i',
        outputPath,
        '-frames:v',
        '1',
        previewFramePath,
      ],
      { allowNonZero: true, timeoutMs: 25_000, label: 'FFmpeg · Remotion Mid Frame' },
    )

    // Folha de contato 3x1 (15%, 50%, 85%) para inspeção temporal rápida pela IA
    const t1 = Math.max(0, durationActual * 0.15)
    const t2 = Math.max(0, durationActual * 0.5)
    const t3 = Math.max(0, Math.min(Math.max(0, durationActual - 0.05), durationActual * 0.85))
    await runFfmpegResult(
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        ...decoderPrefix,
        '-ss',
        t1.toFixed(3),
        '-i',
        outputPath,
        ...decoderPrefix,
        '-ss',
        t2.toFixed(3),
        '-i',
        outputPath,
        ...decoderPrefix,
        '-ss',
        t3.toFixed(3),
        '-i',
        outputPath,
        '-filter_complex',
        '[0:v]scale=426:-2[a];[1:v]scale=426:-2[b];[2:v]scale=426:-2[c];[a][b][c]hstack=inputs=3',
        '-frames:v',
        '1',
        '-q:v',
        '4',
        previewStripPath,
      ],
      { allowNonZero: true, timeoutMs: 25_000, label: 'FFmpeg · Remotion Preview Strip' },
    )

    const fileSizeBytes = fs.statSync(outputPath).size
    const sha256 = sha256FileSync(outputPath) || ''
    const hasAlpha = transparentBackground && outputFormat !== 'mp4_h264'

    const manifest: RemotionCompositionManifest = {
      compositionId: compSeg,
      version: resolvedVersion,
      title: req.title || compSeg,
      projectId: req.projectId,
      editorProjectId: req.editorProjectId ?? null,
      runId,
      engine: 'remotion_react_tsx',
      outputPath,
      sourceProjectDir,
      manifestPath,
      tsxPath,
      inputPropsPath,
      previewFramePath: fs.existsSync(previewFramePath) ? previewFramePath : null,
      previewStripPath: fs.existsSync(previewStripPath) ? previewStripPath : null,
      width: probe.width || bounds.width,
      height: probe.height || bounds.height,
      fps: bounds.fps,
      frameCount: bounds.frameCount,
      durationSec: Number(durationActual.toFixed(3)),
      hasAlpha,
      outputFormat,
      compositionRole: role,
      fileSizeBytes,
      sha256,
      renderElapsedMs: Date.now() - startedAt,
      remotionVersion: remotionInstall.version,
      mediaBindings: stagedMedia.staged,
      extraFileNames,
      artisticRationale: req.artisticRationale?.trim() || null,
      editorAssetId: null,
      renderedAt: new Date().toISOString(),
      editable: true,
    }

    writeAtomicJsonFile(manifestPath, manifest)

    // 10. Portão de transparência para títulos sobre vídeo (mesma regra rígida do Code Lab)
    let titleAlphaQuality: RemotionRenderResult['titleAlphaQuality']
    if (role === 'title_overlay') {
      titleAlphaQuality = await inspectRenderedTitleAlpha({
        compositionId: manifest.compositionId,
        engine: 'hyperframes_html',
        version: manifest.version,
        outputPath: manifest.outputPath,
        sourceProjectDir: manifest.sourceProjectDir,
        manifestPath: manifest.manifestPath,
        htmlPath: manifest.tsxPath,
        parametersPath: manifest.inputPropsPath,
        previewFramePath: manifest.previewFramePath,
        width: manifest.width,
        height: manifest.height,
        fps: manifest.fps,
        frameCount: manifest.frameCount,
        durationSec: manifest.durationSec,
        hasAlpha: manifest.hasAlpha,
        outputFormat: manifest.outputFormat,
        fileSizeBytes: manifest.fileSizeBytes,
        sha256: manifest.sha256,
        renderElapsedMs: manifest.renderElapsedMs,
        editable: true,
      })
      if (!titleAlphaQuality.verified || !titleAlphaQuality.clean) {
        return {
          ok: false,
          manifest,
          inspection: null,
          titleAlphaQuality,
          editorAssetId: null,
          placedClipId: null,
          error: `TITLE_ALPHA_QUALITY_FAILED: ${titleAlphaQuality.reason} Refaça a composição Remotion sem fundo sólido, placas grandes ou gradientes atrás das letras; mantenha fundo transparente e renderize nova versão.`,
        }
      }
    }

    // 11. Verificação pixel-level non-blank
    let nonBlankVerified = false
    const inspectTarget = manifest.previewFramePath ?? outputPath
    const lumaStats = await inspectImageSignalStats(inspectTarget, false)
    if (fileSizeBytes > 512) {
      if (hasAlpha) {
        const alphaStats = await inspectImageSignalStats(inspectTarget, true)
        const hasVisibleAlpha = alphaStats.yMax !== null ? alphaStats.yMax > 2 : false
        const hasNonZeroLuma = lumaStats.yMax !== null ? lumaStats.yMax > 2 : false
        nonBlankVerified = hasVisibleAlpha && hasNonZeroLuma
      } else if (lumaStats.yMax !== null) {
        nonBlankVerified = lumaStats.yMax > 4 || (lumaStats.yMin !== null && lumaStats.yMax - lumaStats.yMin > 2)
      }
    }

    // 12. Auto-importação no Editor (preservando origem 'remotion' e editabilidade)
    let editorAssetId: string | null = null
    let placedClipId: string | null = null
    if (req.autoImportToEditor !== false && !req.previewOnly && req.editorProjectId) {
      try {
        const bridge = await this.assetBridge.importToEditor({
          editorProjectId: req.editorProjectId,
          filePath: outputPath,
          displayName: `${manifest.title} (Remotion v${manifest.version})`,
          originKind: 'remotion',
          license: 'Atlas Remotion Composition (Original Authorial Video)',
          commercialUseVerified: true,
          provenanceId: `remotion:${manifest.compositionId}:v${manifest.version}`,
          recipeId: manifest.compositionId,
          sourceProjectDir: manifest.sourceProjectDir,
          parameters: {
            version: manifest.version,
            engine: 'remotion_react_tsx',
            compositionId: manifest.compositionId,
            tsxPath: manifest.tsxPath,
            manifestPath: manifest.manifestPath,
            hasAlpha: manifest.hasAlpha,
          },
          placeOnTimeline: req.placeOnTimeline ?? null,
        })
        if (bridge.ok) {
          editorAssetId = bridge.assetId
          placedClipId = bridge.placedClipId
          manifest.editorAssetId = editorAssetId
          writeAtomicJsonFile(manifestPath, manifest)
        }
      } catch (err) {
        logger.warn('remotion.auto_import_failed', {
          projectId: req.projectId,
          editorProjectId: req.editorProjectId,
          compositionId: manifest.compositionId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    logger.info('remotion.composition_rendered', {
      projectId: req.projectId,
      compositionId: manifest.compositionId,
      version: manifest.version,
      format: manifest.outputFormat,
      width: manifest.width,
      height: manifest.height,
      fps: manifest.fps,
      durationSec: manifest.durationSec,
      elapsedMs: manifest.renderElapsedMs,
      nonBlankVerified,
      editorAssetId,
    })

    return {
      ok: true,
      manifest,
      inspection: {
        probedWidth: probe.width || bounds.width,
        probedHeight: probe.height || bounds.height,
        probedDurationSec: durationActual,
        hasAlpha: probe.hasAlpha || hasAlpha,
        nonBlankVerified,
      },
      ...(titleAlphaQuality ? { titleAlphaQuality } : {}),
      editorAssetId,
      placedClipId,
    }
  }

  listCompositions(input: {
    projectId: string
    runId?: string
    runtimeHomeOverride?: string | null
    includePreviewUrl?: boolean
  }): RemotionCompositionSummary[] {
    const remotionDir = this.resolveRemotionDir(input.projectId, input.runId, input.runtimeHomeOverride)
    if (!fs.existsSync(remotionDir)) return []

    const grouped = new Map<string, RemotionCompositionManifest[]>()
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(remotionDir, { withFileTypes: true })
    } catch {
      return []
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const manifestPath = path.join(remotionDir, entry.name, 'remotion.manifest.json')
      if (!fs.existsSync(manifestPath)) continue
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as RemotionCompositionManifest
        if (!parsed.compositionId || typeof parsed.version !== 'number') continue
        const list = grouped.get(parsed.compositionId) ?? []
        list.push(parsed)
        grouped.set(parsed.compositionId, list)
      } catch {
        /* ignora manifesto corrompido */
      }
    }

    const summaries: RemotionCompositionSummary[] = []
    for (const [compositionId, manifests] of grouped.entries()) {
      manifests.sort((a, b) => a.version - b.version)
      const latest = manifests[manifests.length - 1]!
      const previewFile =
        latest.previewFramePath && fs.existsSync(latest.previewFramePath)
          ? latest.previewFramePath
          : latest.previewStripPath && fs.existsSync(latest.previewStripPath)
            ? latest.previewStripPath
            : null
      summaries.push({
        compositionId,
        latestVersion: latest.version,
        versions: manifests.map((m) => m.version),
        title: latest.title,
        width: latest.width,
        height: latest.height,
        fps: latest.fps,
        durationSec: latest.durationSec,
        hasAlpha: latest.hasAlpha,
        outputFormat: latest.outputFormat,
        compositionRole: latest.compositionRole,
        outputPath: latest.outputPath,
        outputExists: Boolean(latest.outputPath && fs.existsSync(latest.outputPath)),
        previewFramePath: previewFile,
        previewUrl:
          input.includePreviewUrl === false || !previewFile
            ? null
            : localImageThumbUrl(previewFile, 360) ?? localImageUrl(previewFile),
        editorAssetId: latest.editorAssetId ?? null,
        renderedAt: latest.renderedAt,
        renderElapsedMs: latest.renderElapsedMs,
        mediaCount: latest.mediaBindings?.length ?? 0,
      })
    }

    summaries.sort((a, b) => b.renderedAt.localeCompare(a.renderedAt))
    return summaries
  }

  getComposition(input: {
    projectId: string
    runId?: string
    compositionId: string
    version?: number
    runtimeHomeOverride?: string | null
    includePreviewUrl?: boolean
  }): RemotionCompositionDetail | null {
    const remotionDir = this.resolveRemotionDir(input.projectId, input.runId, input.runtimeHomeOverride)
    if (!fs.existsSync(remotionDir)) return null
    const compSeg = sanitizeRuntimeSegment(input.compositionId, 'remotion_comp')

    const versions: number[] = []
    const prefix = `${compSeg}_v`
    for (const entry of fs.readdirSync(remotionDir)) {
      if (!entry.startsWith(prefix)) continue
      const parsed = Number.parseInt(entry.slice(prefix.length), 10)
      if (Number.isFinite(parsed) && String(parsed) === entry.slice(prefix.length)) {
        versions.push(parsed)
      }
    }
    versions.sort((a, b) => a - b)
    if (versions.length === 0) return null

    const targetVer =
      typeof input.version === 'number' && versions.includes(input.version)
        ? input.version
        : versions[versions.length - 1]!
    const dir = path.join(remotionDir, `${compSeg}_v${targetVer}`)
    const manifestPath = path.join(dir, 'remotion.manifest.json')
    if (!fs.existsSync(manifestPath)) return null

    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as RemotionCompositionManifest
      const tsxSource = fs.existsSync(manifest.tsxPath) ? fs.readFileSync(manifest.tsxPath, 'utf8') : ''
      const inputProps = fs.existsSync(manifest.inputPropsPath)
        ? (JSON.parse(fs.readFileSync(manifest.inputPropsPath, 'utf8')) as Record<string, unknown>)
        : {}
      const extraFiles: Record<string, string> = {}
      const srcDir = path.join(dir, 'src')
      for (const name of manifest.extraFileNames ?? []) {
        const filePath = path.join(srcDir, name)
        if (fs.existsSync(filePath)) {
          extraFiles[name] = fs.readFileSync(filePath, 'utf8')
        }
      }
      const previewFile =
        manifest.previewFramePath && fs.existsSync(manifest.previewFramePath)
          ? manifest.previewFramePath
          : null
      return {
        manifest,
        tsxSource,
        extraFiles,
        inputProps,
        previewUrl:
          input.includePreviewUrl === false || !previewFile
            ? null
            : localImageThumbUrl(previewFile, 640) ?? localImageUrl(previewFile),
        versions,
      }
    } catch {
      return null
    }
  }

  deleteComposition(input: {
    projectId: string
    runId?: string
    compositionId: string
    version?: number
    runtimeHomeOverride?: string | null
  }): { deleted: number } {
    const remotionDir = this.resolveRemotionDir(input.projectId, input.runId, input.runtimeHomeOverride)
    if (!fs.existsSync(remotionDir)) return { deleted: 0 }
    const compSeg = sanitizeRuntimeSegment(input.compositionId, 'remotion_comp')
    const prefix = `${compSeg}_v`
    let deleted = 0

    for (const entry of fs.readdirSync(remotionDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue
      const suffix = entry.name.slice(prefix.length)
      const ver = Number.parseInt(suffix, 10)
      if (!Number.isFinite(ver) || String(ver) !== suffix) continue
      if (typeof input.version === 'number' && ver !== input.version) continue
      const target = path.resolve(remotionDir, entry.name)
      const check = validateContainedPath(target, [remotionDir])
      if (!check.allowed) continue
      cleanDirBestEffort(target)
      deleted += 1
    }
    return { deleted }
  }
}

export const defaultRemotionCompositionEngine = new RemotionCompositionEngine()
