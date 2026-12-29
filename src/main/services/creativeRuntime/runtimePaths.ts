/**
 * Resolução de diretórios isolados do Atlas Creative Runtime.
 *
 * Padrão no host atual: `D:\AtlasStudio-CreativeRuntime` (quando `D:\` existe),
 * sobrescrevível via `ATLAS_CREATIVE_RUNTIME_HOME` e com fallback para
 * `%USERPROFILE%\.atlas-studio\creative-runtime` em máquinas sem unidade D:.
 *
 * Mantém ambientes, caches, modelos e demos completamente isolados do código-fonte
 * do Atlas, da instalação oficial e dos dados de produções reais.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CreativeRuntimePaths } from '../../../shared/creativeRuntime/types'

export const DEFAULT_WINDOWS_CREATIVE_RUNTIME_DIR = 'D:\\AtlasStudio-CreativeRuntime'

export function resolveCreativeRuntimeHome(overrideHome?: string | null): string {
  const explicit = overrideHome?.trim() || process.env.ATLAS_CREATIVE_RUNTIME_HOME?.trim()
  if (explicit) return path.resolve(explicit)

  if (process.platform === 'win32') {
    try {
      if (fs.existsSync('D:\\')) {
        return DEFAULT_WINDOWS_CREATIVE_RUNTIME_DIR
      }
    } catch {
      /* fallback para home do usuário */
    }
  }
  return path.join(os.homedir(), '.atlas-studio', 'creative-runtime')
}

export function resolveCreativeRuntimePaths(overrideHome?: string | null): CreativeRuntimePaths {
  const rootDir = resolveCreativeRuntimeHome(overrideHome)
  const envsDir = path.join(rootDir, 'envs')
  const cacheDir = path.join(rootDir, 'cache')
  const assetsDir = path.join(rootDir, 'assets')
  const registryDir = path.join(rootDir, 'registry')

  return {
    rootDir,
    envsDir,
    pythonVisionEnvDir: path.join(envsDir, 'python-vision'),
    nodeMotionEnvDir: path.join(envsDir, 'node-motion'),
    remotionEnvDir: path.join(envsDir, 'remotion'),
    cacheDir,
    uvCacheDir: path.join(cacheDir, 'uv'),
    npmCacheDir: path.join(cacheDir, 'npm'),
    modelsDir: path.join(rootDir, 'models'),
    assetsDir,
    fontsDir: path.join(assetsDir, 'fonts'),
    lutsDir: path.join(assetsDir, 'luts'),
    texturesDir: path.join(assetsDir, 'textures'),
    toolsDir: path.join(rootDir, 'tools'),
    registryDir,
    registryStateFile: path.join(registryDir, 'runtime-state.json'),
    jobsDir: path.join(rootDir, 'jobs'),
    workspacesDir: path.join(rootDir, 'workspaces'),
    demosDir: path.join(rootDir, 'demos'),
  }
}

export function ensureCreativeRuntimeDirectories(overrideHome?: string | null): CreativeRuntimePaths {
  const paths = resolveCreativeRuntimePaths(overrideHome)
  const dirs = [
    paths.rootDir,
    paths.envsDir,
    paths.cacheDir,
    paths.uvCacheDir,
    paths.npmCacheDir,
    paths.modelsDir,
    paths.assetsDir,
    paths.fontsDir,
    paths.lutsDir,
    paths.texturesDir,
    paths.toolsDir,
    paths.registryDir,
    paths.jobsDir,
    paths.workspacesDir,
    paths.demosDir,
  ]
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return paths
}

/**
 * Sanitiza um segmento de identificador para uso seguro em nomes de diretórios no Windows/POSIX.
 */
export function sanitizeRuntimeSegment(raw: string, fallback = 'default'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\.{2,}/g, '_')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 64)
  return cleaned || fallback
}

/**
 * Retorna um workspace efêmero/isolado exclusivo de uma produção, garantindo que
 * o caminho resolvido permaneça estritamente dentro de `paths.workspacesDir`.
 */
export function resolveProductionCreativeWorkspace(
  paths: CreativeRuntimePaths,
  projectId: string,
  runId?: string | null,
): string {
  const projSeg = sanitizeRuntimeSegment(projectId, 'project')
  const runSeg = sanitizeRuntimeSegment(runId || 'default', 'default')
  const target = path.resolve(paths.workspacesDir, projSeg, runSeg)
  const rel = path.relative(path.resolve(paths.workspacesDir), target)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('CREATIVE_RUNTIME_PATH_ESCAPE: workspace fora do diretório autorizado.')
  }
  fs.mkdirSync(target, { recursive: true })
  return target
}

/** Calcula tamanho total aproximado de um arquivo ou pasta com limite seguro de profundidade/entradas. */
export function measurePathSizeBytes(
  targetPath: string | null | undefined,
  opts: { maxDepth?: number; maxEntries?: number } = {},
): number | null {
  if (!targetPath) return null
  try {
    const stat = fs.statSync(targetPath)
    if (stat.isFile()) return stat.size
    if (!stat.isDirectory()) return null

    const maxDepth = opts.maxDepth ?? 4
    const maxEntries = opts.maxEntries ?? 4000
    let total = 0
    let visited = 0

    const walk = (dir: string, depth: number) => {
      if (depth > maxDepth || visited >= maxEntries) return
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (visited >= maxEntries) return
        visited += 1
        const full = path.join(dir, entry.name)
        if (entry.isSymbolicLink()) continue
        if (entry.isFile()) {
          try {
            total += fs.statSync(full).size
          } catch {
            /* ignore */
          }
        } else if (entry.isDirectory()) {
          walk(full, depth + 1)
        }
      }
    }

    walk(targetPath, 0)
    return total
  } catch {
    return null
  }
}

export function writeAtomicJsonFile(filePath: string, data: unknown): void {
  const resolved = path.resolve(filePath)
  fs.mkdirSync(path.dirname(resolved), { recursive: true })
  const temp = `${resolved}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(temp, resolved)
}
