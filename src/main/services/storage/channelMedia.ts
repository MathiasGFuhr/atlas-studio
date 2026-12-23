import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import { clearImageDataUrlCache } from './profilePhoto'

const MAX_BYTES = 8 * 1024 * 1024
const ALLOWED_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])

function channelsRoot(): string {
  return path.resolve(getUserDataPath(), 'channels')
}

function isInsideChannelsRoot(candidate: string): boolean {
  const root = channelsRoot().toLowerCase()
  const target = path.resolve(candidate).toLowerCase()
  const rel = path.relative(root, target)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function channelDir(channelId: string): string {
  const trimmed = String(channelId ?? '').trim()
  if (!trimmed || /[\\/]/.test(trimmed) || trimmed === '.' || trimmed === '..') {
    throw new Error('ID de canal inválido.')
  }
  const dest = path.resolve(channelsRoot(), trimmed)
  if (!isInsideChannelsRoot(dest)) {
    throw new Error('ID de canal inválido.')
  }
  return dest
}

export function importChannelImage(
  sourcePath: string,
  channelId: string,
  filenameStem: string,
): string {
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
    throw new Error('A imagem deve ter no máximo 8 MB.')
  }

  const destDir = channelDir(channelId)
  fs.mkdirSync(destDir, { recursive: true })

  // Copia antes de apagar: a origem pode ser o próprio arquivo atual, e a cópia pode falhar.
  const incoming = path.join(destDir, `.novo-${process.pid}-${Date.now()}${ext}`)
  try {
    fs.copyFileSync(resolved, incoming)
  } catch (error) {
    fs.rmSync(incoming, { force: true })
    throw error
  }

  for (const name of fs.readdirSync(destDir)) {
    if (name.toLowerCase().startsWith(filenameStem.toLowerCase())) {
      try {
        fs.unlinkSync(path.join(destDir, name))
      } catch {
        /* ignore */
      }
    }
  }

  const dest = path.join(destDir, `${filenameStem}${ext}`)
  fs.renameSync(incoming, dest)
  clearImageDataUrlCache(dest)
  return dest
}

export function removeChannelMedia(channelId: string) {
  const destDir = channelDir(channelId)
  if (!fs.existsSync(destDir)) return
  clearImageDataUrlCache()
  fs.rmSync(destDir, { recursive: true, force: true })
}

export function removeVideoThumbnailFile(filePath: string) {
  if (!filePath?.trim()) return
  try {
    const resolved = path.resolve(filePath)
    clearImageDataUrlCache(resolved)
    if (!isInsideChannelsRoot(resolved)) return
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      fs.unlinkSync(resolved)
    }
  } catch {
    /* ignore */
  }
}
