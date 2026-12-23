import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'

const MAX_BYTES = 8 * 1024 * 1024
const MAX_PREVIEW_READ_BYTES = 16 * 1024 * 1024
const ALLOWED_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

function profileDir(): string {
  return path.join(getUserDataPath(), 'profile')
}

type ImageCacheEntry = {
  mtimeMs: number
  size: number
  dataUrl: string | null
}

/** Evita re-ler e re-encodar a mesma thumbnail/avatar a cada troca de aba. */
const imageDataUrlCache = new Map<string, ImageCacheEntry>()
/** Teto do cache (LRU por tamanho) para não reter centenas de MB de base64 no processo principal. */
const IMAGE_CACHE_MAX_CHARS = 48 * 1024 * 1024
let imageCacheChars = 0

function cacheDelete(key: string) {
  const entry = imageDataUrlCache.get(key)
  if (!entry) return
  imageCacheChars -= entry.dataUrl?.length ?? 0
  imageDataUrlCache.delete(key)
}

function cacheSet(key: string, entry: ImageCacheEntry) {
  cacheDelete(key)
  imageDataUrlCache.set(key, entry)
  imageCacheChars += entry.dataUrl?.length ?? 0
  for (const oldest of imageDataUrlCache.keys()) {
    if (imageCacheChars <= IMAGE_CACHE_MAX_CHARS || oldest === key) break
    cacheDelete(oldest)
  }
}

export function readImageDataUrl(filePath: string): string | null {
  const trimmed = typeof filePath === 'string' ? filePath.trim() : ''
  if (!trimmed) return null
  // Bloqueia caminhos UNC (prevenção contra vazamento NTLM/SMB)
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return null
  const resolved = path.resolve(trimmed)
  const ext = path.extname(resolved).toLowerCase()
  const mime = MIME_BY_EXT[ext]
  if (!mime) return null

  let stat: fs.Stats
  try {
    stat = fs.statSync(resolved)
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_PREVIEW_READ_BYTES) {
      cacheDelete(resolved)
      return null
    }
  } catch {
    cacheDelete(resolved)
    return null
  }

  const cached = imageDataUrlCache.get(resolved)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    // Reinsere para marcar como usado recentemente.
    imageDataUrlCache.delete(resolved)
    imageDataUrlCache.set(resolved, cached)
    return cached.dataUrl
  }

  try {
    const buffer = fs.readFileSync(resolved)
    const dataUrl =
      buffer.byteLength === 0 ? null : `data:${mime};base64,${buffer.toString('base64')}`
    cacheSet(resolved, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      dataUrl,
    })
    return dataUrl
  } catch {
    cacheDelete(resolved)
    return null
  }
}

export function clearImageDataUrlCache(filePath?: string) {
  if (!filePath?.trim()) {
    imageDataUrlCache.clear()
    imageCacheChars = 0
    return
  }
  cacheDelete(path.resolve(filePath))
}

export function importProfilePhoto(sourcePath: string): string {
  const resolved = path.resolve(sourcePath)
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('Arquivo de imagem não encontrado.')
  }
  const ext = path.extname(resolved).toLowerCase()
  if (!ALLOWED_EXT.has(ext)) {
    throw new Error('Use uma imagem PNG, JPG, GIF ou WEBP.')
  }
  const size = fs.statSync(resolved).size
  if (size > MAX_BYTES) {
    throw new Error('A foto deve ter no máximo 8 MB.')
  }

  const destDir = profileDir()
  fs.mkdirSync(destDir, { recursive: true })
  // Copia antes de apagar: a origem pode ser a própria foto atual, e a cópia pode falhar.
  const incoming = path.join(destDir, `.novo-${process.pid}-${Date.now()}${ext}`)
  try {
    fs.copyFileSync(resolved, incoming)
  } catch (error) {
    fs.rmSync(incoming, { force: true })
    throw error
  }
  clearProfilePhotoFiles()
  const dest = path.join(destDir, `avatar${ext}`)
  fs.renameSync(incoming, dest)
  return dest
}

export function clearProfilePhotoFiles() {
  const destDir = profileDir()
  if (!fs.existsSync(destDir)) return
  for (const name of fs.readdirSync(destDir)) {
    if (!name.toLowerCase().startsWith('avatar')) continue
    try {
      fs.unlinkSync(path.join(destDir, name))
    } catch {
      /* ignore */
    }
  }
}
