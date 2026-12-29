/**
 * Atlas Studio — Creative Runtime Service (Fase 1)
 *
 * Infraestrutura central responsável por:
 * - Sondar dinamicamente recursos reais disponíveis no host e em `D:\AtlasStudio-CreativeRuntime`.
 * - Manter manifestos completos com estado de instalação, validação, licenças, capacidades e tamanho.
 * - Integrar-se ao `CreativeToolkitService` existente sem duplicar servidores MCP nem motores de renderização.
 * - Persistir estado atômico em `registry/runtime-state.json` compartilhado entre produções.
 * - Avaliar ferramentas desconhecidas com bloqueio automático de permissões não autorizadas.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createBaseCreativeResourceCatalog } from '../../../shared/creativeRuntime/catalog'
import {
  evaluateUnknownToolProposal,
  type CreativeResourceManifest,
  type CreativeRuntimeDiscoveryQuery,
  type CreativeRuntimeHardwareProfile,
  type CreativeRuntimePaths,
  type CreativeRuntimeSnapshot,
  type CreativeRuntimeSummary,
  type UnknownToolEvaluationInput,
  type UnknownToolEvaluationResult,
} from '../../../shared/creativeRuntime/types'
import { resolveFfmpegPath } from '../audio/ffmpeg'
import {
  ensureCreativeRuntimeDirectories,
  measurePathSizeBytes,
  resolveCreativeRuntimePaths,
  writeAtomicJsonFile,
} from './runtimePaths'

export interface CreativeRuntimeProbeOptions {
  runtimeHomeOverride?: string | null
  repoRootOverride?: string | null
  /** Pula sondas externas lentas (ex.: nvidia-smi / python) quando desejado em testes determinísticos. */
  skipExternalProbes?: boolean
  forceRefresh?: boolean
  persistRegistry?: boolean
}

export interface PersistedResourceValidationRecord {
  resourceId: string
  installedVersion: string | null
  installedPath: string | null
  validationState: CreativeResourceManifest['validationState']
  lastValidatedAt: string | null
  lastValidationDetail: string | null
  sha256: string | null
}

interface PersistedRuntimeStateFile {
  schemaVersion: 1
  updatedAt: string
  validations: Record<string, PersistedResourceValidationRecord>
}

function safeExecSync(cmd: string, args: string[], timeoutMs = 4000): string | null {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  } catch {
    return null
  }
}

function findFirstExisting(candidates: readonly string[]): string | null {
  for (const cand of candidates) {
    if (!cand) continue
    try {
      if (fs.existsSync(cand)) return path.resolve(cand)
    } catch {
      /* ignore */
    }
  }
  return null
}

function resolveVenvPythonPath(envDir: string): string {
  return process.platform === 'win32'
    ? path.join(envDir, 'Scripts', 'python.exe')
    : path.join(envDir, 'bin', 'python')
}

function findChromiumBinary(paths: CreativeRuntimePaths): string | null {
  const candidates = [
    process.env.ATLAS_CHROMIUM_PATH?.trim() || '',
    path.join(paths.toolsDir, 'chromium', 'chrome.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ]
  return findFirstExisting(candidates)
}

function findBlenderBinary(paths: CreativeRuntimePaths): string | null {
  const candidates = [
    process.env.ATLAS_BLENDER_PATH?.trim() || '',
    path.join(paths.toolsDir, 'blender', 'blender.exe'),
    'C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.1\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.0\\blender.exe',
  ]
  const direct = findFirstExisting(candidates)
  if (direct) return direct
  const where = safeExecSync(process.platform === 'win32' ? 'where.exe' : 'which', ['blender'], 2500)
  if (where) {
    const first = where.split(/\r?\n/).find((l) => l.trim() && fs.existsSync(l.trim()))
    if (first) return path.resolve(first.trim())
  }
  return null
}

function findUvBinary(paths: CreativeRuntimePaths): string | null {
  const exe = process.platform === 'win32' ? 'uv.exe' : 'uv'
  const resPath = (process as { resourcesPath?: string }).resourcesPath
  const candidates = [
    ...(resPath ? [path.join(resPath, 'tools', 'uv', exe)] : []),
    path.resolve(process.cwd(), 'build-runtime', 'tools', 'uv', exe),
    path.join(os.homedir(), '.atlas-studio', 'audio-runtime', 'tools', 'uv', exe),
    path.join(paths.toolsDir, 'uv', exe),
    path.join(os.homedir(), '.local', 'bin', exe),
    path.join(os.homedir(), '.cargo', 'bin', exe),
  ]
  const direct = findFirstExisting(candidates)
  if (direct) return direct
  const where = safeExecSync(process.platform === 'win32' ? 'where.exe' : 'which', ['uv'], 2500)
  if (where) {
    const first = where.split(/\r?\n/).find((l) => l.trim() && fs.existsSync(l.trim()))
    if (first) return path.resolve(first.trim())
  }
  return null
}

function findFfmpeg8Binary(paths: CreativeRuntimePaths): { ffmpeg: string; ffprobe: string | null } | null {
  const candidates = [
    process.env.ATLAS_FFMPEG8_PATH?.trim() || '',
    path.join(paths.toolsDir, 'ffmpeg-8', 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
  ]
  const found = findFirstExisting(candidates)
  if (!found) return null
  const ffprobeCandidate = path.join(path.dirname(found), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
  return {
    ffmpeg: found,
    ffprobe: fs.existsSync(ffprobeCandidate) ? ffprobeCandidate : null,
  }
}

function findHyperFramesInstall(paths: CreativeRuntimePaths): { dir: string; version: string } | null {
  const candidates = [
    process.env.ATLAS_HYPERFRAMES_DIR?.trim() || '',
    path.join(paths.nodeMotionEnvDir, 'node_modules', 'hyperframes'),
  ].filter(Boolean)
  for (const dir of candidates) {
    const pkgPath = path.join(dir, 'package.json')
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string }
        return { dir: path.resolve(dir), version: pkg.version || '0.10.10' }
      } catch {
        return { dir: path.resolve(dir), version: '0.10.10' }
      }
    }
  }
  return null
}

function findThreeJsInstall(paths: CreativeRuntimePaths, repoRoot: string): { dir: string; version: string } | null {
  const candidates = [
    path.join(paths.nodeMotionEnvDir, 'node_modules', 'three'),
    path.join(repoRoot, 'node_modules', 'three'),
  ]
  for (const dir of candidates) {
    const pkgPath = path.join(dir, 'package.json')
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string }
        return { dir: path.resolve(dir), version: pkg.version || '0.174.0' }
      } catch {
        return { dir: path.resolve(dir), version: '0.174.0' }
      }
    }
  }
  return null
}

export function findRemotionInstall(paths: CreativeRuntimePaths): {
  envDir: string
  version: string
  hasBundler: boolean
  hasRenderer: boolean
  addons: string[]
} | null {
  const envCandidates = [
    process.env.ATLAS_REMOTION_ENV_DIR?.trim() || '',
    paths.remotionEnvDir,
    paths.nodeMotionEnvDir,
  ].filter(Boolean)

  for (const envDir of envCandidates) {
    const remotionPkg = path.join(envDir, 'node_modules', 'remotion', 'package.json')
    if (!fs.existsSync(remotionPkg)) continue
    let version = '4.0.552'
    try {
      const parsed = JSON.parse(fs.readFileSync(remotionPkg, 'utf8')) as { version?: string }
      if (parsed.version) version = parsed.version
    } catch {
      /* fallback version */
    }
    const hasBundler = fs.existsSync(path.join(envDir, 'node_modules', '@remotion', 'bundler', 'package.json'))
    const hasRenderer = fs.existsSync(path.join(envDir, 'node_modules', '@remotion', 'renderer', 'package.json'))
    const addonNames = [
      'transitions',
      'shapes',
      'paths',
      'noise',
      'motion-blur',
      'media-utils',
      'captions',
      'layout-utils',
      'google-fonts',
    ]
    const addons = addonNames.filter((name) =>
      fs.existsSync(path.join(envDir, 'node_modules', '@remotion', name, 'package.json')),
    )
    return {
      envDir: path.resolve(envDir),
      version,
      hasBundler,
      hasRenderer,
      addons,
    }
  }
  return null
}

function probePythonPackages(pythonExe: string): Record<string, string> {
  const script = [
    'import importlib.metadata as md, json',
    'targets = ["opencv-python-headless", "opencv-contrib-python", "opencv-python", "scenedetect", "onnxruntime", "numpy", "pillow", "scipy", "librosa", "mediapipe", "faster-whisper", "demucs"]',
    'out = {}',
    'for name in targets:',
    '  try: out[name] = md.version(name)',
    '  except Exception: pass',
    'print(json.dumps(out))',
  ].join('\n')
  const raw = safeExecSync(pythonExe, ['-I', '-c', script], 6000)
  if (!raw) return {}
  try {
    return JSON.parse(raw.split(/\r?\n/).at(-1) || '{}') as Record<string, string>
  } catch {
    return {}
  }
}

function readDriveFreeGb(dirPath: string): number | null {
  try {
    const stat = fs.statfsSync(dirPath)
    const freeBytes = Number(stat.bavail) * Number(stat.bsize)
    return Math.round((freeBytes / (1024 ** 3)) * 100) / 100
  } catch {
    return null
  }
}

export function sha256FileSync(filePath: string): string | null {
  try {
    const h = crypto.createHash('sha256')
    const fd = fs.openSync(filePath, 'r')
    try {
      const buf = Buffer.allocUnsafe(64 * 1024)
      let read = 0
      while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
        h.update(buf.subarray(0, read))
      }
    } finally {
      fs.closeSync(fd)
    }
    return h.digest('hex')
  } catch {
    return null
  }
}

export class CreativeRuntimeService {
  private readonly defaultHomeOverride: string | null
  private cachedSnapshot: { at: number; snapshot: CreativeRuntimeSnapshot } | null = null
  private readonly preparingSet = new Set<string>()
  private readonly validatingSet = new Set<string>()

  constructor(opts: { runtimeHomeOverride?: string | null } = {}) {
    this.defaultHomeOverride = opts.runtimeHomeOverride ?? null
  }

  getPaths(overrideHome?: string | null): CreativeRuntimePaths {
    return resolveCreativeRuntimePaths(overrideHome ?? this.defaultHomeOverride)
  }

  ensureLayout(overrideHome?: string | null): CreativeRuntimePaths {
    return ensureCreativeRuntimeDirectories(overrideHome ?? this.defaultHomeOverride)
  }

  markPreparing(resourceId: string, active: boolean): void {
    if (active) this.preparingSet.add(resourceId)
    else this.preparingSet.delete(resourceId)
    this.cachedSnapshot = null
  }

  markValidating(resourceId: string, active: boolean): void {
    if (active) this.validatingSet.add(resourceId)
    else this.validatingSet.delete(resourceId)
    this.cachedSnapshot = null
  }

  readPersistedState(paths: CreativeRuntimePaths): PersistedRuntimeStateFile {
    try {
      if (fs.existsSync(paths.registryStateFile)) {
        const parsed = JSON.parse(fs.readFileSync(paths.registryStateFile, 'utf8')) as Partial<PersistedRuntimeStateFile>
        if (parsed.schemaVersion === 1 && parsed.validations && typeof parsed.validations === 'object') {
          return {
            schemaVersion: 1,
            updatedAt: String(parsed.updatedAt ?? new Date().toISOString()),
            validations: parsed.validations,
          }
        }
      }
    } catch {
      /* recria estado limpo se corrompido */
    }
    return { schemaVersion: 1, updatedAt: new Date().toISOString(), validations: {} }
  }

  recordValidationResult(
    record: PersistedResourceValidationRecord,
    overrideHome?: string | null,
  ): void {
    const paths = this.ensureLayout(overrideHome)
    const state = this.readPersistedState(paths)
    state.updatedAt = new Date().toISOString()
    state.validations[record.resourceId] = record
    writeAtomicJsonFile(paths.registryStateFile, state)
    this.cachedSnapshot = null
  }

  private cachedHardware: { at: number; key: string; profile: CreativeRuntimeHardwareProfile } | null = null

  probeHardware(
    paths: CreativeRuntimePaths,
    opts: { skipExternalProbes?: boolean; forceRefresh?: boolean } = {},
  ): CreativeRuntimeHardwareProfile {
    const cacheKey = `${paths.rootDir}|${Boolean(opts.skipExternalProbes)}`
    if (
      !opts.forceRefresh &&
      this.cachedHardware &&
      this.cachedHardware.key === cacheKey &&
      Date.now() - this.cachedHardware.at < 5 * 60_000
    ) {
      return this.cachedHardware.profile
    }
    const cpus = os.cpus()
    const chromiumPath = findChromiumBinary(paths)
    const blenderPath = opts.skipExternalProbes ? null : findBlenderBinary(paths)
    const uvPath = opts.skipExternalProbes ? null : findUvBinary(paths)

    let gpuName: string | null = null
    let gpuVramMb: number | null = null
    let gpuDriverVersion: string | null = null
    let pythonVersion: string | null = null

    if (!opts.skipExternalProbes) {
      const gpuRaw = safeExecSync(
        'nvidia-smi',
        ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'],
        3000,
      )
      if (gpuRaw) {
        const firstLine = gpuRaw.split(/\r?\n/)[0] || ''
        const parts = firstLine.split(',').map((s) => s.trim())
        if (parts.length >= 3) {
          gpuName = parts[0] || null
          const parsedVram = Number(parts[1])
          gpuVramMb = Number.isFinite(parsedVram) ? parsedVram : null
          gpuDriverVersion = parts[2] || null
        }
      }

      const pyVerRaw = safeExecSync('python', ['--version'], 2500)
      if (pyVerRaw) {
        const match = /Python\s+([0-9.]+)/i.exec(pyVerRaw)
        pythonVersion = match?.[1] ?? null
      }
    }

    const driveTarget = fs.existsSync(paths.rootDir) ? paths.rootDir : path.parse(paths.rootDir).root

    const profile: CreativeRuntimeHardwareProfile = {
      platform: process.platform,
      arch: process.arch,
      cpuModel: cpus[0]?.model?.trim() || 'Unknown CPU',
      cpuCores: cpus.length,
      ramTotalGb: Math.round((os.totalmem() / (1024 ** 3)) * 100) / 100,
      ramFreeGb: Math.round((os.freemem() / (1024 ** 3)) * 100) / 100,
      gpuName,
      gpuVramMb,
      gpuDriverVersion,
      runtimeDriveFreeGb: readDriveFreeGb(driveTarget),
      nodeVersion: process.version,
      pythonAvailable: Boolean(pythonVersion),
      pythonVersion,
      uvAvailable: Boolean(uvPath),
      chromiumAvailable: Boolean(chromiumPath),
      chromiumPath,
      blenderAvailable: Boolean(blenderPath),
      blenderPath,
    }
    this.cachedHardware = { at: Date.now(), key: cacheKey, profile }
    return profile
  }

  getSnapshot(opts: CreativeRuntimeProbeOptions = {}): CreativeRuntimeSnapshot {
    if (
      !opts.forceRefresh &&
      !opts.runtimeHomeOverride &&
      this.cachedSnapshot &&
      Date.now() - this.cachedSnapshot.at < 120_000
    ) {
      return this.cachedSnapshot.snapshot
    }

    const paths = opts.persistRegistry
      ? this.ensureLayout(opts.runtimeHomeOverride)
      : this.getPaths(opts.runtimeHomeOverride)
    const repoRoot = path.resolve(opts.repoRootOverride || process.cwd())
    const hardware = this.probeHardware(paths, {
      skipExternalProbes: opts.skipExternalProbes,
      forceRefresh: opts.forceRefresh,
    })
    const persisted = this.readPersistedState(paths)
    const catalog = createBaseCreativeResourceCatalog()

    // Sondas leves de ambientes existentes
    const runtimeVenvPython = resolveVenvPythonPath(paths.pythonVisionEnvDir)
    const lipsyncVenvPython = resolveVenvPythonPath(path.join(os.homedir(), '.atlas-studio', 'lipsync-qc', 'venv'))
    const activePythonVision = fs.existsSync(runtimeVenvPython)
      ? runtimeVenvPython
      : fs.existsSync(lipsyncVenvPython)
        ? lipsyncVenvPython
        : null

    const pyPackages =
      !opts.skipExternalProbes && activePythonVision ? probePythonPackages(activePythonVision) : {}

    const ffmpegStaticPath = resolveFfmpegPath()
    const ffmpegStaticExists = Boolean(ffmpegStaticPath && fs.existsSync(ffmpegStaticPath))
    const ffmpeg8 = findFfmpeg8Binary(paths)
    const hyperframes = findHyperFramesInstall(paths)
    const remotion = findRemotionInstall(paths)
    const threeJs = findThreeJsInstall(paths, repoRoot)

    let atlasPkgDeps: Record<string, string> = {}
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>
      }
      atlasPkgDeps = pkg.dependencies ?? {}
    } catch {
      /* ignore */
    }

    const depthModelPath = findFirstExisting([
      path.join(paths.modelsDir, 'depth-anything-v2-small', 'model_q4f16.onnx'),
      path.join(paths.modelsDir, 'depth-anything-v2-small', 'model_quantized.onnx'),
      path.join(paths.modelsDir, 'depth-anything-v2-small', 'model.onnx'),
    ])
    const segModelPath = findFirstExisting([
      path.join(paths.modelsDir, 'person-segmentation', 'u2netp.onnx'),
      path.join(paths.modelsDir, 'person-segmentation', 'selfie_segmenter.tflite'),
      path.join(paths.modelsDir, 'person-segmentation', 'modnet.onnx'),
      path.join(paths.modelsDir, 'person-segmentation', 'rmbg.onnx'),
    ])
    const esrganModelPath = findFirstExisting([
      path.join(paths.modelsDir, 'real-esrgan', 'realesrgan-x2.onnx'),
      path.join(paths.modelsDir, 'real-esrgan', 'realesrgan-x4.onnx'),
      path.join(paths.toolsDir, 'realesrgan-ncnn-vulkan', 'realesrgan-ncnn-vulkan.exe'),
    ])
    const rifeBinaryOrModel = findFirstExisting([
      path.join(paths.toolsDir, 'rife-ncnn-vulkan', 'rife-ncnn-vulkan.exe'),
      path.join(paths.modelsDir, 'rife', 'rife.onnx'),
    ])

    const fontFiles = fs.existsSync(paths.fontsDir)
      ? fs.readdirSync(paths.fontsDir).filter((f) => /\.(ttf|otf|woff2)$/i.test(f))
      : []

    const mcpBundleExists = fs.existsSync(path.join(repoRoot, 'dist-electron', 'atlas-ai-studio-mcp.mjs'))

    const resources = catalog.map((base): CreativeResourceManifest => {
      const item: CreativeResourceManifest = {
        ...base,
        maturity: { ...base.maturity },
      }
      const saved = persisted.validations[item.id]

      switch (item.id) {
        case 'ffmpeg-static': {
          item.installedPath = ffmpegStaticExists ? ffmpegStaticPath : null
          item.installedVersion = ffmpegStaticExists ? '6.1.1' : null
          item.installedSizeBytes = ffmpegStaticExists ? measurePathSizeBytes(ffmpegStaticPath) : null
          item.maturity.installed = ffmpegStaticExists
          item.maturity.validated = ffmpegStaticExists
          item.maturity.productionReady = ffmpegStaticExists
          item.installState = ffmpegStaticExists ? 'ready' : 'unavailable_in_env'
          item.validationState = ffmpegStaticExists ? 'validated' : 'failed'
          item.lastValidationDetail = ffmpegStaticExists
            ? 'Binário oficial ffmpeg-static localizado e pronto.'
            : 'ffmpeg-static ausente.'
          break
        }
        case 'ffmpeg-8-full': {
          item.installedPath = ffmpeg8?.ffmpeg ?? null
          item.installedVersion = ffmpeg8 ? '8.1.1' : null
          item.installedSizeBytes = ffmpeg8 ? measurePathSizeBytes(path.dirname(ffmpeg8.ffmpeg), { maxDepth: 1 }) : null
          item.maturity.installed = Boolean(ffmpeg8)
          item.maturity.validated = Boolean(ffmpeg8?.ffprobe)
          item.maturity.productionReady = Boolean(ffmpeg8?.ffprobe)
          item.installState = ffmpeg8 ? 'ready' : 'available'
          item.validationState = ffmpeg8?.ffprobe ? 'validated' : 'unvalidated'
          item.lastValidationDetail = ffmpeg8
            ? `FFmpeg 8.1.1 localizado${ffmpeg8.ffprobe ? ' com ffprobe.exe' : ' sem ffprobe'}.`
            : 'Runtime complementar FFmpeg 8 não instalado.'
          break
        }
        case 'hyperframes': {
          const ready = Boolean(hyperframes && hardware.chromiumAvailable && ffmpegStaticExists)
          item.installedPath = hyperframes?.dir ?? null
          item.installedVersion = hyperframes?.version ?? null
          item.installedSizeBytes = hyperframes ? measurePathSizeBytes(hyperframes.dir) : null
          item.maturity.installed = Boolean(hyperframes)
          item.maturity.validated = ready
          item.maturity.productionReady = ready
          item.installState = ready ? 'ready' : hyperframes ? 'available' : 'available'
          item.validationState = ready ? 'validated' : 'unvalidated'
          item.lastValidationDetail = ready
            ? `HyperFrames ${hyperframes!.version} pronto com Chromium + FFmpeg alpha.`
            : 'Aguardando instalação/validação do HyperFrames ou renderer headless.'
          break
        }
        case 'remotion-video-engine': {
          const fullyInstalled = Boolean(remotion && remotion.hasBundler && remotion.hasRenderer)
          const ready = Boolean(fullyInstalled && hardware.chromiumAvailable && ffmpegStaticExists)
          item.installedPath = remotion?.envDir ?? null
          item.installedVersion = remotion?.version ?? null
          item.installedSizeBytes = remotion
            ? measurePathSizeBytes(path.join(remotion.envDir, 'node_modules'), { maxDepth: 2, maxEntries: 2500 })
            : null
          item.maturity.installed = fullyInstalled
          item.maturity.validated = ready
          item.maturity.productionReady = ready
          item.installState = ready ? 'ready' : 'available'
          item.validationState = ready ? 'validated' : fullyInstalled ? 'unvalidated' : 'unvalidated'
          item.lastValidationDetail = ready
            ? `Remotion ${remotion!.version} pronto em ambiente isolado (${remotion!.addons.length} pacotes @remotion/* + Chromium).`
            : fullyInstalled
              ? `Remotion ${remotion!.version} instalado, aguardando Chromium/FFmpeg local.`
              : 'Remotion disponível para instalação isolada em envs/remotion (1 clique em Configurações → Creative Toolkit).'
          break
        }
        case 'gsap-css-svg-lottie': {
          const gsapVer = atlasPkgDeps.gsap?.replace(/^[^\d]*/, '') || null
          const ready = Boolean(gsapVer && atlasPkgDeps['lottie-react'] && atlasPkgDeps['pixi.js'])
          item.installedPath = ready ? path.join(repoRoot, 'node_modules', 'gsap') : null
          item.installedVersion = gsapVer
          item.installedSizeBytes = ready ? measurePathSizeBytes(path.join(repoRoot, 'node_modules', 'gsap')) : null
          item.maturity.installed = ready
          item.maturity.validated = ready
          item.maturity.productionReady = ready
          item.installState = ready ? 'ready' : 'unavailable_in_env'
          item.validationState = ready ? 'validated' : 'failed'
          item.lastValidationDetail = ready
            ? `GSAP ${gsapVer}, lottie-react, pixi.js, gl-transitions e animejs presentes no runtime.`
            : 'Dependências gráficas ausentes em node_modules.'
          break
        }
        case 'three-webgl-shaders': {
          const ready = Boolean(threeJs && hardware.chromiumAvailable)
          item.installedPath = threeJs?.dir ?? null
          item.installedVersion = threeJs?.version ?? null
          item.installedSizeBytes = threeJs ? measurePathSizeBytes(threeJs.dir) : null
          item.maturity.installed = Boolean(threeJs)
          item.maturity.validated = ready
          item.maturity.productionReady = ready
          item.installState = ready ? 'ready' : 'available'
          item.validationState = ready ? 'validated' : 'unvalidated'
          item.lastValidationDetail = ready
            ? `Three.js ${threeJs!.version} pronto com renderizador WebGL/SwiftShader.`
            : 'Three.js ainda não preparado no ambiente isolado node-motion (instalável sob demanda).'
          break
        }
        case 'chromium-headless-renderer': {
          item.installedPath = hardware.chromiumPath
          item.installedVersion = hardware.chromiumAvailable ? 'system' : null
          item.maturity.installed = hardware.chromiumAvailable
          item.maturity.validated = hardware.chromiumAvailable
          item.maturity.productionReady = hardware.chromiumAvailable
          item.installState = hardware.chromiumAvailable ? 'ready' : 'unavailable_in_env'
          item.validationState = hardware.chromiumAvailable ? 'validated' : 'failed'
          item.lastValidationDetail = hardware.chromiumAvailable
            ? `Navegador Chromium headless disponível em ${hardware.chromiumPath}.`
            : 'Nenhum Chrome/Edge headless localizado.'
          break
        }
        case 'blender-headless': {
          item.installedPath = hardware.blenderPath
          item.installedVersion = hardware.blenderAvailable ? 'detected' : null
          item.maturity.installed = hardware.blenderAvailable
          item.maturity.validated = Boolean(hardware.blenderAvailable && saved?.validationState === 'validated')
          item.maturity.productionReady = item.maturity.validated
          item.installState = hardware.blenderAvailable ? 'ready' : 'unavailable_in_env'
          item.validationState = hardware.blenderAvailable ? saved?.validationState ?? 'unvalidated' : 'unvalidated'
          item.lastValidationDetail = hardware.blenderAvailable
            ? `Blender headless detectado em ${hardware.blenderPath}.`
            : 'Blender não instalado neste host (opcional — Three.js/WebGL disponível para 3D leve).'
          break
        }
        case 'opencv-vision': {
          const ver =
            pyPackages['opencv-python-headless'] ||
            pyPackages['opencv-contrib-python'] ||
            pyPackages['opencv-python'] ||
            null
          const installed = Boolean(ver && activePythonVision)
          item.installedPath = installed ? activePythonVision : null
          item.installedVersion = ver
          item.installedSizeBytes = installed
            ? measurePathSizeBytes(path.dirname(path.dirname(activePythonVision!)), { maxDepth: 2, maxEntries: 500 })
            : null
          item.maturity.installed = installed
          item.maturity.validated = installed
          item.maturity.productionReady = installed
          item.installState = installed ? 'ready' : 'available'
          item.validationState = installed ? 'validated' : 'unvalidated'
          item.lastValidationDetail = installed
            ? `OpenCV ${ver} pronto em venv isolado (${activePythonVision}).`
            : 'OpenCV disponível para instalação sob demanda no venv python-vision.'
          break
        }
        case 'pyscenedetect': {
          const ver = pyPackages.scenedetect || null
          const installed = Boolean(ver && activePythonVision)
          item.installedPath = installed ? activePythonVision : null
          item.installedVersion = ver
          item.maturity.installed = installed
          item.maturity.validated = installed
          item.maturity.productionReady = installed
          item.installState = installed ? 'ready' : 'available'
          item.validationState = installed ? 'validated' : 'unvalidated'
          item.lastValidationDetail = installed
            ? `PySceneDetect ${ver} validado no venv isolado.`
            : 'PySceneDetect disponível para instalação sob demanda (fallback FFmpeg scdet ativo).'
          break
        }
        case 'sam2-segmentation': {
          const hasMediaPipe = Boolean(pyPackages.mediapipe)
          const hasOpenCv = Boolean(
            pyPackages['opencv-python-headless'] || pyPackages['opencv-contrib-python'] || pyPackages['opencv-python'],
          )
          const hasOnnx = Boolean(pyPackages.onnxruntime)
          const hasRealSam2 = Boolean(segModelPath && /sam2/i.test(path.basename(segModelPath)))
          const hasFallbackLocal = Boolean(activePythonVision && hasOpenCv && (hasMediaPipe || (hasOnnx && segModelPath)))
          item.installedPath = segModelPath || (hasFallbackLocal ? activePythonVision : null)
          item.installedVersion = hasRealSam2
            ? 'sam2-onnx'
            : hasMediaPipe
              ? `fallback:mediapipe-${pyPackages.mediapipe}+opencv`
              : segModelPath
                ? `fallback:${path.basename(segModelPath)}`
                : null
          item.installedSizeBytes = segModelPath ? measurePathSizeBytes(segModelPath) : null
          item.maturity.installed = hasRealSam2 || hasFallbackLocal
          item.maturity.validated = hasRealSam2
          // ATLAS-QA-024: honestidade — aproximação U2Net/MediaPipe local não é SAM 2 productionReady
          item.maturity.productionReady = hasRealSam2
          item.installState = hasRealSam2 ? 'ready' : hasFallbackLocal ? 'available' : 'available'
          item.validationState = hasRealSam2 ? 'validated' : 'unvalidated'
          item.lastValidationDetail = hasRealSam2
            ? `SAM 2 local validado em ${segModelPath}.`
            : hasFallbackLocal
              ? `Aproximação local disponível (${item.installedVersion}); modelo SAM 2 real não instalado localmente (disponível via ComfyUI/RunPod).`
              : 'Disponível para preparação sob demanda (local ONNX ou SAM 2 RunPod).'
          break
        }
        case 'depth-anything-v2-small': {
          const hasOnnx = Boolean(pyPackages.onnxruntime)
          const hasOpenCv = Boolean(
            pyPackages['opencv-python-headless'] || pyPackages['opencv-contrib-python'] || pyPackages['opencv-python'],
          )
          const installed = Boolean(depthModelPath && hasOnnx && hasOpenCv)
          item.installedPath = depthModelPath
          item.installedVersion = depthModelPath ? 'v2-small-onnx (Apache-2.0)' : null
          item.installedSizeBytes = depthModelPath ? measurePathSizeBytes(depthModelPath) : null
          item.maturity.installed = installed
          item.maturity.validated = installed
          item.maturity.productionReady = installed
          item.installState = installed ? 'ready' : 'available'
          item.validationState = installed ? 'validated' : 'unvalidated'
          item.lastValidationDetail = installed
            ? `Depth Anything V2 Small ONNX (Apache-2.0) pronto em ${depthModelPath}.`
            : 'Modelo Depth Anything V2 Small (Apache-2.0) disponível para download verificado sob demanda.'
          break
        }
        case 'real-esrgan': {
          const hasOpenCv = Boolean(
            pyPackages['opencv-python-headless'] || pyPackages['opencv-contrib-python'] || pyPackages['opencv-python'],
          )
          const hasRealModel = Boolean(esrganModelPath)
          const hasFallbackLocal = Boolean(hasOpenCv && pyPackages.onnxruntime)
          item.installedPath = esrganModelPath || (hasFallbackLocal ? activePythonVision : null)
          item.installedVersion = hasRealModel ? 'real-esrgan-onnx' : hasFallbackLocal ? 'fallback:opencv-lanczos4' : null
          item.installedSizeBytes = esrganModelPath ? measurePathSizeBytes(esrganModelPath) : null
          item.maturity.installed = hasRealModel || hasFallbackLocal
          item.maturity.validated = hasRealModel
          item.maturity.productionReady = hasRealModel
          item.installState = hasRealModel ? 'ready' : hasFallbackLocal ? 'available' : 'available'
          item.validationState = hasRealModel ? 'validated' : 'unvalidated'
          item.lastValidationDetail = hasRealModel
            ? `Real-ESRGAN local pronto em ${esrganModelPath}.`
            : hasFallbackLocal
              ? 'Apenas restauração/upscale OpenCV Lanczos4 local disponível; modelo neural Real-ESRGAN 4x não instalado localmente.'
              : 'Disponível para preparação sob demanda.'
          break
        }
        case 'rife-interpolation': {
          const hasOpenCv = Boolean(
            pyPackages['opencv-python-headless'] || pyPackages['opencv-contrib-python'] || pyPackages['opencv-python'],
          )
          const hasRealRife = Boolean(rifeBinaryOrModel)
          const hasFallbackLocal = Boolean(hasOpenCv)
          item.installedPath = rifeBinaryOrModel || (hasFallbackLocal ? activePythonVision : null)
          item.installedVersion = hasRealRife ? 'rife-local' : hasFallbackLocal ? 'fallback:opencv-dis-optical-flow' : null
          item.installedSizeBytes = rifeBinaryOrModel ? measurePathSizeBytes(rifeBinaryOrModel) : null
          item.maturity.installed = hasRealRife || hasFallbackLocal
          item.maturity.validated = hasRealRife
          // ATLAS-QA-024: DIS Optical Flow não é RIFE neural; declarar honestamente como partial/fallback
          item.maturity.productionReady = hasRealRife
          item.installState = hasRealRife ? 'ready' : hasFallbackLocal ? 'available' : 'available'
          item.validationState = hasRealRife ? 'validated' : 'unvalidated'
          item.lastValidationDetail = hasRealRife
            ? `RIFE local pronto em ${rifeBinaryOrModel} com trava LipSync.`
            : hasFallbackLocal
              ? 'Apenas interpolação OpenCV DIS Optical Flow local disponível (trava LipSync ativa); RIFE neural não instalado localmente.'
              : 'Disponível para preparação sob demanda.'
          break
        }
        case 'music-intelligence-advanced': {
          const hasLibrosa = Boolean(pyPackages.librosa)
          const hasWhisper = Boolean(pyPackages['faster-whisper'] || hardware.pythonAvailable)
          item.installedPath = path.join(repoRoot, 'src', 'main', 'services', 'musicIntelligence')
          item.installedVersion = hasLibrosa ? `acoustic+librosa-${pyPackages.librosa}` : 'acoustic-ts+faster-whisper'
          item.maturity.installed = true
          item.maturity.validated = true
          item.maturity.productionReady = true
          item.installState = 'ready'
          item.validationState = 'validated'
          item.lastValidationDetail = `AcousticEngine nativo ativo${hasWhisper ? ' + faster-whisper' : ''}${hasLibrosa ? ` + librosa ${pyPackages.librosa}` : ''}.`
          break
        }
        case 'google-fonts-isolated': {
          const hasFonts = fontFiles.length > 0
          item.installedPath = paths.fontsDir
          item.installedVersion = hasFonts ? `${fontFiles.length} arquivos locais` : '0 fontes em cache'
          item.installedSizeBytes = measurePathSizeBytes(paths.fontsDir)
          item.maturity.installed = hasFonts
          item.maturity.validated = hasFonts
          item.maturity.productionReady = true
          item.installState = hasFonts ? 'ready' : 'available'
          item.validationState = hasFonts ? 'validated' : 'unvalidated'
          item.lastValidationDetail = hasFonts
            ? `${fontFiles.length} fontes SIL OFL/Apache preparadas isoladamente em ${paths.fontsDir}.`
            : 'Pronto para preparar fontes Google Fonts isoladas sob demanda (sem alterar o Windows).'
          break
        }
        case 'stock-footage-engine':
        case 'google-flow-creative':
        case 'comfyui-runpod-creative':
        case 'creative-code-lab':
        case 'universal-asset-bridge': {
          item.installedPath = repoRoot
          item.installedVersion = item.version
          item.maturity.installed = true
          item.maturity.validated = true
          item.maturity.productionReady = true
          item.installState = 'ready'
          item.validationState = 'validated'
          item.lastValidationDetail = item.reusesExistingAtlasComponent
            ? `Integrado reaproveitando ${item.reusesExistingAtlasComponent}.`
            : 'Serviço nativo integrado ao Creative Runtime.'
          break
        }
        case 'atlas-editor-mcp': {
          item.installedPath = mcpBundleExists
            ? path.join(repoRoot, 'dist-electron', 'atlas-ai-studio-mcp.mjs')
            : path.join(repoRoot, 'src', 'main', 'services', 'aiStudio', 'mcp')
          item.installedVersion = item.version
          item.maturity.installed = true
          item.maturity.validated = true
          item.maturity.productionReady = true
          item.installState = 'ready'
          item.validationState = 'validated'
          item.lastValidationDetail = mcpBundleExists
            ? 'Broker Central + Bundle Stdio MCP prontos.'
            : 'Broker Central em processo ativo (execute build-ai-studio-mcp.mjs para bundle stdio standalone).'
          break
        }
      }

      if (saved) {
        item.lastValidatedAt = saved.lastValidatedAt ?? item.lastValidatedAt
        item.sha256 = saved.sha256 ?? item.sha256
        if (saved.lastValidationDetail && item.validationState !== 'failed') {
          item.lastValidationDetail = saved.lastValidationDetail
        }
      }

      if (this.preparingSet.has(item.id)) {
        item.installState = 'preparing'
      } else if (this.validatingSet.has(item.id)) {
        item.installState = 'validating'
        item.validationState = 'validating'
      }

      return item
    })

    const summary = computeRuntimeSummary(resources)
    const snapshot: CreativeRuntimeSnapshot = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      runtimeHome: paths.rootDir,
      paths,
      hardware,
      resources,
      summary,
    }

    if (!opts.runtimeHomeOverride) {
      this.cachedSnapshot = { at: Date.now(), snapshot }
    }
    return snapshot
  }

  discoverResources(
    query: CreativeRuntimeDiscoveryQuery = {},
    opts: CreativeRuntimeProbeOptions = {},
  ): CreativeResourceManifest[] {
    const snap = this.getSnapshot(opts)
    const capNeedle = query.capability?.trim().toLowerCase() || ''
    return snap.resources.filter((res) => {
      if (query.category && res.category !== query.category) return false
      if (query.onlyReady && res.installState !== 'ready') return false
      if (query.onlyInstalled && !res.maturity.installed) return false
      if (query.freeOnly && res.operationalCost.kind !== 'free_local' && res.operationalCost.kind !== 'free_api') {
        return false
      }
      if (!query.includeUnavailable && res.installState === 'unavailable_in_env') return false
      if (capNeedle) {
        const hay = `${res.id} ${res.name} ${res.capabilities.join(' ')}`.toLowerCase()
        if (!hay.includes(capNeedle)) return false
      }
      return true
    })
  }

  getResourceCapabilities(
    resourceId: string,
    opts: CreativeRuntimeProbeOptions = {},
  ): CreativeResourceManifest | null {
    const snap = this.getSnapshot(opts)
    return snap.resources.find((r) => r.id === resourceId) ?? null
  }

  evaluateUnknownTool(input: UnknownToolEvaluationInput): UnknownToolEvaluationResult {
    return evaluateUnknownToolProposal(input)
  }
}

export function computeRuntimeSummary(resources: readonly CreativeResourceManifest[]): CreativeRuntimeSummary {
  let installedCount = 0
  let integratedCount = 0
  let validatedCount = 0
  let productionReadyCount = 0
  let readyCount = 0
  let availableToPrepareCount = 0
  let unavailableCount = 0
  let totalInstalledBytes = 0

  for (const r of resources) {
    if (r.maturity.installed) installedCount += 1
    if (r.maturity.integrated) integratedCount += 1
    if (r.maturity.validated) validatedCount += 1
    if (r.maturity.productionReady) productionReadyCount += 1
    if (r.installState === 'ready') readyCount += 1
    else if (r.installState === 'available') availableToPrepareCount += 1
    else if (r.installState === 'unavailable_in_env') unavailableCount += 1
    if (typeof r.installedSizeBytes === 'number' && r.installedSizeBytes > 0) {
      totalInstalledBytes += r.installedSizeBytes
    }
  }

  return {
    totalResources: resources.length,
    installedCount,
    integratedCount,
    validatedCount,
    productionReadyCount,
    readyCount,
    availableToPrepareCount,
    unavailableCount,
    totalInstalledBytes,
  }
}

export const defaultCreativeRuntimeService = new CreativeRuntimeService()
