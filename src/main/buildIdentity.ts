import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { getMainDir } from './paths'

export interface AtlasBuildInfo {
  product?: string
  version?: string
  commit: string | null
  commitShort: string | null
  branch?: string | null
  dirty?: boolean
  dirtyFileCount?: number
  builtAt: string
  sourceHash: string
  sourceFileCount?: number
  bundleHash?: string
  bundleFileCount?: number
}

let cachedBuildInfo: AtlasBuildInfo | null | undefined

/** Lê `build-info.json` gerado por `scripts/write-build-info.mjs` ao lado do main.js compilado. */
export function getBuildInfo(): AtlasBuildInfo | null {
  if (cachedBuildInfo !== undefined) return cachedBuildInfo
  try {
    const p = path.join(getMainDir(), 'build-info.json')
    cachedBuildInfo = fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, 'utf8')) as AtlasBuildInfo) : null
  } catch {
    cachedBuildInfo = null
  }
  return cachedBuildInfo
}

export function describeBuild(info: AtlasBuildInfo | null = getBuildInfo()): string {
  if (!info) return 'build sem identificação'
  return `build ${info.commitShort ?? 'sem-commit'}${info.dirty ? '+dirty' : ''} · ${info.builtAt}`
}

export type BundleFreshness =
  | { ok: true; skipped?: string }
  | { ok: false; reason: string; message: string }

/**
 * Impede que o Electron execute silenciosamente um bundle mais antigo que o código-fonte
 * (causa raiz P1 da auditoria). Só se aplica a execuções não empacotadas a partir do repositório.
 */
export async function verifyBundleFreshness(): Promise<BundleFreshness> {
  if (app.isPackaged) return { ok: true, skipped: 'packaged' }
  if (process.env.VITE_DEV_SERVER_URL) return { ok: true, skipped: 'vite_dev_server' }
  if (process.env.ATLAS_E2E === '1') return { ok: true, skipped: 'e2e' }
  if (process.env.ATLAS_ALLOW_STALE_BUNDLE === '1') return { ok: true, skipped: 'override_ATLAS_ALLOW_STALE_BUNDLE' }

  const repoRoot = app.getAppPath()
  const helper = path.join(repoRoot, 'scripts', 'lib', 'sourceFingerprint.mjs')
  if (!fs.existsSync(helper)) return { ok: true, skipped: 'no_repo_sources' }
  try {
    const mod = (await import(/* @vite-ignore */ pathToFileURL(helper).href)) as {
      checkBuildFreshness: (root: string) => { fresh: boolean; reason: string }
    }
    const res = mod.checkBuildFreshness(repoRoot)
    if (res.fresh) return { ok: true }
    const message =
      res.reason === 'missing_build_info'
        ? 'Este bundle não possui identificação de build (dist-electron/build-info.json).'
        : res.reason === 'bundle_modified'
          ? 'Os arquivos compilados foram alterados depois do build registrado.'
          : 'O código-fonte foi alterado depois do último build: o Electron executaria uma versão desatualizada.'
    return {
      ok: false,
      reason: res.reason,
      message: `${message}\n\nExecute "npm run build" (ou use scripts\\launch-beta-pilot.cmd, que recompila automaticamente) antes de abrir o Atlas Studio.`,
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'freshness_check_failed',
      message: `Não foi possível verificar o build: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}
