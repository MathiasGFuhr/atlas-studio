import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import { extractBinaryImageDimensions } from '../aiStudio/referenceTransportOptimizer'
import { clearImageDataUrlCache } from './profilePhoto'
import type { ArtistReferenceRole } from '../../../shared/aiStudio/types'

/**
 * Permite CharacterSheets em 4K PNG de alta resolução (ex.: 20–35 MB) sem recomprimir nem degradar.
 */
const MAX_ARTIST_IDENTITY_IMAGE_BYTES = 64 * 1024 * 1024
const ALLOWED_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])

function artistIdentityRoot(channelId: string): string {
  const trimmed = String(channelId ?? '').trim()
  if (!trimmed || /[\\/]/.test(trimmed) || trimmed === '.' || trimmed === '..') {
    throw new Error('ID de artista/canal inválido para armazenamento de identidade visual.')
  }
  const channelsBase = path.resolve(getUserDataPath(), 'channels')
  const dest = path.resolve(channelsBase, trimmed, 'artist-identity')
  const rel = path.relative(channelsBase.toLowerCase(), dest.toLowerCase())
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Caminho de armazenamento de identidade visual inválido.')
  }
  return dest
}

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return cleaned || fallback
}

export interface ImportedArtistIdentityImage {
  localPath: string
  sha256: string
  fileSize: number
  width: number | null
  height: number | null
  mimeType: string
}

/**
 * Copia uma imagem oficial fornecida pelo usuário para o cofre permanente do artista
 * (`<userData>/channels/<channelId>/artist-identity/<role>/...`):
 * - Preserva o arquivo original em qualidade 100% intacta (sem recompressão).
 * - Nunca sobrescreve arquivos anteriores (usa sufixo temporal + hash curto), preservando histórico.
 * - Nunca altera nem remove arquivos externos pré-existentes.
 */
export function importArtistIdentityImage(params: {
  sourceFilePath: string
  channelId: string
  role: ArtistReferenceRole
  memberId?: string | null
  equipmentId?: string | null
}): ImportedArtistIdentityImage {
  const resolved = path.resolve(params.sourceFilePath)
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('Arquivo de imagem oficial não encontrado no disco.')
  }
  const ext = path.extname(resolved).toLowerCase()
  if (!ALLOWED_IMAGE_EXT.has(ext)) {
    throw new Error('Formato não suportado. Utilize PNG, JPG, JPEG ou WEBP.')
  }
  const stats = fs.statSync(resolved)
  if (stats.size === 0) {
    throw new Error('O arquivo de imagem selecionado está vazio.')
  }
  if (stats.size > MAX_ARTIST_IDENTITY_IMAGE_BYTES) {
    throw new Error('A imagem excede o limite de 64 MB.')
  }

  const buf = fs.readFileSync(resolved)
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
  const dims = extractBinaryImageDimensions(buf)

  const roleFolder = sanitizeSegment(params.role, 'ref')
  const subParts = [roleFolder]
  if (params.memberId?.trim()) {
    subParts.push(`member-${sanitizeSegment(params.memberId, 'musico')}`)
  } else if (params.equipmentId?.trim()) {
    subParts.push(`equip-${sanitizeSegment(params.equipmentId, 'item')}`)
  }

  const destDir = path.join(artistIdentityRoot(params.channelId), ...subParts)
  fs.mkdirSync(destDir, { recursive: true })

  const baseStem = sanitizeSegment(path.parse(resolved).name, roleFolder)
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  const destPath = path.join(destDir, `${baseStem}-${stamp}-${sha256.slice(0, 8)}${ext}`)
  fs.copyFileSync(resolved, destPath)
  clearImageDataUrlCache(destPath)

  const mimeType =
    ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'

  return {
    localPath: destPath,
    sha256,
    fileSize: buf.length,
    width: dims.width,
    height: dims.height,
    mimeType,
  }
}
