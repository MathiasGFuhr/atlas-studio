import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import { resolveFfmpegPath } from '../audio/ffmpeg'
import { silentProcessManager } from '../process/SilentProcessManager'

export interface ResolvedPythonRuntime {
  command: string
  prefix: string[]
  path: string
  managedByAtlas: boolean
}

export function resolveAudioRuntimeHome(overrideHome?: string | null): string {
  const raw = overrideHome?.trim() || process.env.ATLAS_AUDIO_RUNTIME_HOME?.trim()
  if (raw) return path.resolve(raw)
  return path.join(os.homedir(), '.atlas-studio', 'audio-runtime')
}

export function resolveAudioRuntimeVenvPython(home = resolveAudioRuntimeHome()): string {
  return process.platform === 'win32'
    ? path.join(home, 'venv', 'Scripts', 'python.exe')
    : path.join(home, 'venv', 'bin', 'python')
}

export function resolveBundledUvCandidatePaths(extraToolsDirs: string[] = []): {
  bundled: string[]
  fallback: string[]
} {
  const exe = process.platform === 'win32' ? 'uv.exe' : 'uv'
  const resPath = (process as { resourcesPath?: string }).resourcesPath
  const bundled: string[] = []
  if (resPath) {
    bundled.push(path.join(resPath, 'tools', 'uv', exe))
  }
  bundled.push(path.resolve(process.cwd(), 'build-runtime', 'tools', 'uv', exe))

  const audioHome = resolveAudioRuntimeHome()
  const fallback = [
    path.join(audioHome, 'tools', 'uv', exe),
    ...extraToolsDirs.map((dir) => path.join(dir, 'uv', exe)),
    path.join(os.homedir(), '.atlas-studio', 'creative-runtime', 'tools', 'uv', exe),
    path.join(os.homedir(), '.local', 'bin', exe),
    path.join(os.homedir(), '.cargo', 'bin', exe),
  ]
  return { bundled, fallback }
}

export function resolveBundledUvPathSync(extraToolsDirs: string[] = []): {
  path: string | null
  bundled: boolean
} {
  const { bundled, fallback } = resolveBundledUvCandidatePaths(extraToolsDirs)
  for (const candidate of bundled) {
    if (candidate && fs.existsSync(candidate)) {
      return { path: path.resolve(candidate), bundled: true }
    }
  }
  for (const candidate of fallback) {
    if (candidate && fs.existsSync(candidate)) {
      return { path: path.resolve(candidate), bundled: false }
    }
  }
  return { path: null, bundled: false }
}

export async function resolveBundledUvPath(extraToolsDirs: string[] = []): Promise<{
  path: string | null
  bundled: boolean
}> {
  const direct = resolveBundledUvPathSync(extraToolsDirs)
  if (direct.path) return direct
  const onPath = await silentProcessManager.findExecutableOnPath(['uv'], {
    timeoutMs: 4_000,
    ignoreWindowsApps: true,
  })
  if (onPath && fs.existsSync(onPath)) {
    return { path: path.resolve(onPath), bundled: false }
  }
  return { path: null, bundled: false }
}

/**
 * Resolve o Python para Whisper e Demucs em ordem unificada:
 * 1) Runtime isolado gerenciado pelo Atlas (`~/.atlas-studio/audio-runtime/venv`)
 * 2) Ambientes `python-venv` legados em userData (atual e irmãs Oficial/Dev)
 * 3) Python do sistema (`py -3`, `python`, `python3`), ignorando stub WindowsApps.
 */
export async function resolveManagedAudioPython(opts?: {
  audioRuntimeHome?: string | null
  skipSystemFallback?: boolean
}): Promise<ResolvedPythonRuntime | null> {
  const audioHome = resolveAudioRuntimeHome(opts?.audioRuntimeHome)
  const managedPy = resolveAudioRuntimeVenvPython(audioHome)
  if (fs.existsSync(managedPy)) {
    return {
      command: managedPy,
      prefix: [],
      path: path.resolve(managedPy),
      managedByAtlas: true,
    }
  }

  let userData: string | null = null
  try {
    userData = getUserDataPath()
  } catch {
    userData = null
  }
  if (userData) {
    const appDataRoot = path.dirname(userData)
    const legacyVenvDirs = [
      path.join(userData, 'python-venv'),
      path.join(appDataRoot, 'Atlas Studio', 'python-venv'),
      path.join(appDataRoot, 'Atlas Studio Dev', 'python-venv'),
    ]
    const seen = new Set<string>()
    for (const dir of legacyVenvDirs) {
      const key = path.resolve(dir).toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      for (const rel of [path.join('Scripts', 'python.exe'), path.join('bin', 'python')]) {
        const cand = path.join(dir, rel)
        if (fs.existsSync(cand)) {
          return {
            command: cand,
            prefix: [],
            path: path.resolve(cand),
            managedByAtlas: true,
          }
        }
      }
    }
  }

  if (opts?.skipSystemFallback) return null

  for (const [name, prefix] of [
    ['py', ['-3']],
    ['python', []],
    ['python3', []],
  ] as const) {
    const found = await silentProcessManager.findExecutableOnPath([name], {
      timeoutMs: 5_000,
      ignoreWindowsApps: true,
    })
    if (found) {
      return {
        command: found,
        prefix: [...prefix],
        path: path.resolve(found),
        managedByAtlas: false,
      }
    }
  }

  return null
}

/**
 * Monta variáveis de ambiente para execuções Python/Demucs/Whisper garantindo
 * que o `ffmpeg.exe` embutido no Atlas esteja sempre no início do `PATH`.
 */
export function buildPythonRuntimeEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
  }
  try {
    const ffmpegPath = resolveFfmpegPath()
    if (ffmpegPath && path.isAbsolute(ffmpegPath) && fs.existsSync(ffmpegPath)) {
      const ffmpegDir = path.dirname(ffmpegPath)
      const currentPath = env.PATH || env.Path || ''
      const segments = currentPath.split(path.delimiter).filter(Boolean)
      const alreadyPresent = segments.some(
        (seg) => seg.trim().toLowerCase() === ffmpegDir.toLowerCase(),
      )
      const nextPath = alreadyPresent
        ? currentPath
        : [ffmpegDir, currentPath].filter(Boolean).join(path.delimiter)
      env.PATH = nextPath
      if (process.platform === 'win32') {
        env.Path = nextPath
      }
    }
  } catch {
    /* mantém env padrão se resolveFfmpegPath não estiver disponível */
  }
  return env
}

export function detectSystemChromePath(): string | null {
  if (process.platform === 'win32') {
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files'
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
    const localAppData = process.env.LOCALAPPDATA || path.win32.join(os.homedir(), 'AppData', 'Local')
    const candidates = [
      path.win32.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.win32.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.win32.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.win32.join(programFiles, 'Google', 'Chrome Beta', 'Application', 'chrome.exe'),
    ]
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) return candidate
      } catch {
        /* ignore */
      }
    }
    return null
  }
  if (process.platform === 'darwin') {
    const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    return fs.existsSync(mac) ? mac : null
  }
  for (const candidate of ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium']) {
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

export function isDemucsModelCached(): boolean {
  const home = os.homedir()
  const dirs = [
    process.env.TORCH_HOME ? path.join(process.env.TORCH_HOME, 'hub', 'checkpoints') : '',
    path.join(home, '.cache', 'torch', 'hub', 'checkpoints'),
  ].filter(Boolean)
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) continue
      const files = fs.readdirSync(dir)
      // htdemucs weights (955717e8-8726e21a.th ou qualquer arquivo .th de demucs > 10 MB)
      for (const file of files) {
        if (!file.endsWith('.th')) continue
        const stat = fs.statSync(path.join(dir, file))
        if (stat.size > 10 * 1024 * 1024) return true
      }
    } catch {
      /* ignore */
    }
  }
  return false
}
