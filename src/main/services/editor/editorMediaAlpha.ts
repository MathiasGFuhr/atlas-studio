import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import type { EditorAsset } from '../../../shared/editor/types'

export function editorMediaRoot(): string {
  return path.join(getUserDataPath(), 'editor')
}

export function editorAssetDir(asset: Pick<EditorAsset, 'projectId' | 'id'>): string {
  return path.join(editorMediaRoot(), asset.projectId, asset.id)
}

function alphaMetaPath(asset: Pick<EditorAsset, 'projectId' | 'id'>): string {
  return path.join(editorAssetDir(asset), 'alpha.json')
}

function fileExists(filePath: string | null | undefined): filePath is string {
  if (!filePath) return false
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

/**
 * Overlays WebM gerados pelo Creative Runtime / Code Lab / HyperFrames carregam canal alpha VP9
 * e não podem receber proxy H.264 `.mp4` (que achata a transparência para preto sólido).
 */
export function isKnownAlphaWebmPath(sourcePath: string): boolean {
  return (
    /\.webm$/i.test(sourcePath) &&
    /alpha|hyperframes|codelab|code_lab|remotion|compositions|creative-runtime|creativeruntime/i.test(sourcePath)
  )
}

export function isAlphaCapableVideoPath(sourcePath: string): boolean {
  return /\.(webm|mov)$/i.test(sourcePath)
}

export function isOpaqueMp4Path(filePath: string | null | undefined): boolean {
  return Boolean(filePath && /\.mp4$/i.test(filePath))
}

type AlphaCacheEntry = { hasAlpha: boolean; mtimeMs: number; size: number }
const alphaMemoryCache = new Map<string, AlphaCacheEntry>()

function sourceStatKey(sourcePath: string): { mtimeMs: number; size: number } | null {
  try {
    const stat = fs.statSync(sourcePath)
    if (!stat.isFile()) return null
    return { mtimeMs: Math.round(stat.mtimeMs), size: stat.size }
  } catch {
    return null
  }
}

export function readCachedVideoAlpha(
  asset: Pick<EditorAsset, 'projectId' | 'id' | 'sourcePath'>,
): boolean | null {
  const stat = sourceStatKey(asset.sourcePath)
  if (!stat) return null
  const memKey = `${asset.projectId}|${asset.id}`
  const mem = alphaMemoryCache.get(memKey)
  if (mem && mem.mtimeMs === stat.mtimeMs && mem.size === stat.size) {
    return mem.hasAlpha
  }
  const metaFile = alphaMetaPath(asset)
  if (!fileExists(metaFile)) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as Partial<AlphaCacheEntry>
    if (
      typeof parsed.hasAlpha === 'boolean' &&
      parsed.mtimeMs === stat.mtimeMs &&
      parsed.size === stat.size
    ) {
      alphaMemoryCache.set(memKey, {
        hasAlpha: parsed.hasAlpha,
        mtimeMs: parsed.mtimeMs,
        size: parsed.size,
      })
      return parsed.hasAlpha
    }
  } catch {
    /* cache corrompido será reescrito pelo probe */
  }
  return null
}

export function writeCachedVideoAlpha(
  asset: Pick<EditorAsset, 'projectId' | 'id' | 'sourcePath'>,
  hasAlpha: boolean,
): void {
  const stat = sourceStatKey(asset.sourcePath)
  if (!stat) return
  const entry: AlphaCacheEntry = { hasAlpha, mtimeMs: stat.mtimeMs, size: stat.size }
  alphaMemoryCache.set(`${asset.projectId}|${asset.id}`, entry)
  try {
    const metaFile = alphaMetaPath(asset)
    fs.mkdirSync(path.dirname(metaFile), { recursive: true })
    const tmp = `${metaFile}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(entry), 'utf8')
    fs.renameSync(tmp, metaFile)
  } catch {
    /* non-fatal */
  }
}

export function resolveEditorAssetHasAlphaSync(
  asset: Pick<EditorAsset, 'projectId' | 'id' | 'kind' | 'sourcePath' | 'hasAlpha'>,
): boolean {
  if (asset.kind === 'audio') return false
  if (asset.kind === 'image') return /\.(png|webp|gif|svg|avif)$/i.test(asset.sourcePath)
  if (asset.hasAlpha === true) return true
  const cached = readCachedVideoAlpha(asset)
  if (cached !== null) return cached
  return isKnownAlphaWebmPath(asset.sourcePath)
}
