import path from 'node:path'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { net, protocol } from 'electron'
import { pathToFileURL } from 'node:url'
import { LIPSYNC_AUDIO_EXTENSIONS } from '../../../shared/lipSyncRefs'
import { parseByteRange } from '../../../shared/mediaRange'
import { lipSyncRefRepository } from '../../repositories/lipSyncRefRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { shortsRepository } from '../../repositories/shortsRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowStudioRepository } from '../../repositories/flowStudioRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { isInsideEditorRoot } from '../editor/editorMedia'
import { isVoiceNotePath } from '../audio/VoiceTranscriptionService'
import { getUserDataPath } from '../../paths'
import { ownerStationGate } from '../security/ownerStationGate'
import { getAtlasMediaCacheGeneration } from './atlasMediaCacheSignal'
import { ATLAS_MEDIA_SCHEME, isAllowedImagePath } from './localImageUrl'
import { getImageThumbnail, parseThumbWidth } from './imageThumbnails'

export { ATLAS_MEDIA_SCHEME, toAtlasMediaUrl } from './localImageUrl'

const MEDIA_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.avi': 'video/x-msvideo',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.wmv': 'video/x-ms-wmv',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

let atlasMediaSchemeRegistered = false
let atlasMediaProtocolRegistered = false

export function registerAtlasMediaScheme() {
  if (atlasMediaSchemeRegistered) return
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ATLAS_MEDIA_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
        bypassCSP: true,
      },
    },
  ])
  atlasMediaSchemeRegistered = true
}

function shortsRoot() {
  return path.join(getUserDataPath(), 'shorts')
}

function musicRoot() {
  return path.join(getUserDataPath(), 'music')
}

function musicIntelligenceStemsRoot() {
  return path.join(getUserDataPath(), 'music-intelligence', 'stems')
}

function lipsyncRefsRoot() {
  return path.join(getUserDataPath(), 'lipsync-refs')
}

function flowVideosRoot() {
  return path.join(getUserDataPath(), 'flow-videos')
}

function isInsideRoot(filePath: string, root: string): boolean {
  const resolvedRoot = path.resolve(root).toLowerCase() + path.sep
  return path.resolve(filePath).toLowerCase().startsWith(resolvedRoot)
}

function isAudioFile(filePath: string): boolean {
  return LIPSYNC_AUDIO_EXTENSIONS.includes(path.extname(filePath).toLowerCase())
}

const ALLOWED_CACHE_TTL_MS = 15_000
type AllowedMediaCache = {
  refreshedAt: number
  generation: number
  lipSyncAudios: Set<string>
  projectFolders: string[]
  seedancePlanDirs: string[]
  shortsSources: Set<string>
}
let allowedCache: AllowedMediaCache | null = null
const THUMB_ELIGIBLE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const verifiedAllowedPaths = new Map<string, number>()
const VERIFIED_PATH_TTL_MS = 30_000

function refreshAllowedMediaCache(): AllowedMediaCache {
  const lipSyncAudios = new Set<string>()
  const projectFolders: string[] = []
  const seedancePlanDirs: string[] = []
  const shortsSources = new Set<string>()
  try {
    for (const ref of lipSyncRefRepository.list({ status: 'active' })) {
      const audio = ref.audioPath?.trim()
      if (audio) lipSyncAudios.add(path.resolve(audio).toLowerCase())
    }
  } catch {
    /* repositório ainda não pronto */
  }
  try {
    for (const project of projectRepository.list({ workspace: 'all' })) {
      const folder = project.projectFolderPath?.trim()
      if (folder) projectFolders.push(path.resolve(folder).toLowerCase() + path.sep)
    }
  } catch {
    /* repositório ainda não pronto */
  }
  try {
    const seedanceBase = path.join(getUserDataPath(), 'seedance-director')
    if (fs.existsSync(seedanceBase)) {
      for (const entry of fs.readdirSync(seedanceBase)) {
        const activeJson = path.join(seedanceBase, entry, 'active.json')
        if (!fs.existsSync(activeJson)) continue
        try {
          const parsed = JSON.parse(fs.readFileSync(activeJson, 'utf8')) as { directory?: string }
          if (typeof parsed.directory === 'string' && parsed.directory.trim()) {
            seedancePlanDirs.push(path.resolve(parsed.directory).toLowerCase() + path.sep)
          }
        } catch {
          /* ponteiro inválido ignorado */
        }
      }
    }
  } catch {
    /* diretório seedance ainda não existe */
  }
  try {
    for (const source of shortsRepository.listSourcePaths()) {
      if (source) shortsSources.add(path.resolve(source).toLowerCase())
    }
  } catch {
    /* repositório ainda não pronto */
  }
  allowedCache = {
    refreshedAt: Date.now(),
    generation: getAtlasMediaCacheGeneration(),
    lipSyncAudios,
    projectFolders,
    seedancePlanDirs,
    shortsSources,
  }
  return allowedCache
}

function checkCachedDynamicMedia(resolved: string, isAudio: boolean, cache: AllowedMediaCache): boolean {
  const target = resolved.toLowerCase()
  const ext = path.extname(target)
  if (
    ownerStationGate.getState().allowed &&
    Boolean(MEDIA_TYPES[ext]) &&
    cache.seedancePlanDirs.some((root) => target.startsWith(root))
  ) {
    return true
  }
  if (isAudio) {
    if (cache.lipSyncAudios.has(target)) return true
    if (cache.projectFolders.some((root) => target.startsWith(root))) return true
  }
  if (['.png', '.jpg', '.jpeg', '.webp', '.mp4', '.webm', '.mov', '.m4v'].includes(ext)) {
    if (cache.projectFolders.some((root) => target.startsWith(root))) return true
  }
  return cache.shortsSources.has(target)
}

function isAllowedMediaPath(resolved: string): boolean {
  const previewRoot = path.join(getUserDataPath(), 'atlas-preview')
  if (isInsideRoot(resolved, previewRoot)) {
    if (!ownerStationGate.getState().allowed || !MEDIA_TYPES[path.extname(resolved).toLowerCase()]) return false
    try {
      const relative = path.relative(fs.realpathSync(previewRoot), fs.realpathSync(resolved))
      return Boolean(relative) && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)
    } catch { return false }
  }
  // Seedance has its own private media root; check before generic project/cache rules.
  if (isInsideRoot(resolved, path.join(getUserDataPath(), 'seedance-director'))) {
    return ownerStationGate.getState().allowed && Boolean(MEDIA_TYPES[path.extname(resolved).toLowerCase()])
  }
  const norm = resolved.toLowerCase()
  const now = Date.now()
  const cachedExp = verifiedAllowedPaths.get(norm)
  if (cachedExp && now < cachedExp) {
    return true
  }

  let allowed = false
  if (
    isVoiceNotePath(resolved) ||
    isInsideRoot(resolved, shortsRoot()) ||
    isInsideRoot(resolved, musicRoot()) ||
    (isAudioFile(resolved) && isInsideRoot(resolved, musicIntelligenceStemsRoot())) ||
    isInsideRoot(resolved, flowVideosRoot()) ||
    isAllowedImagePath(resolved) ||
    isInsideEditorRoot(resolved)
  ) {
    allowed = true
  } else {
    try {
      if (
        editorRepository.isKnownSourcePath(resolved) ||
        flowStudioRepository.isKnownImagePath(resolved) ||
        flowImagesRegistry.isKnownImagePath(resolved) ||
        flowVideoRepository.isKnownAssetPath(resolved) ||
        (THUMB_ELIGIBLE_EXT.has(path.extname(resolved).toLowerCase()) &&
          aiStudioRepository.isKnownArtistIdentityImagePath(resolved))
      ) {
        allowed = true
      }
    } catch {
      /* repositório ainda não pronto */
    }
    if (!allowed) {
      const isAudio = isAudioFile(resolved)
      if (isAudio && isInsideRoot(resolved, lipsyncRefsRoot())) {
        allowed = true
      } else {
        if (
          allowedCache &&
          allowedCache.generation === getAtlasMediaCacheGeneration() &&
          now - allowedCache.refreshedAt < ALLOWED_CACHE_TTL_MS
        ) {
          allowed = checkCachedDynamicMedia(resolved, isAudio, allowedCache)
        } else {
          const fresh = refreshAllowedMediaCache()
          allowed = checkCachedDynamicMedia(resolved, isAudio, fresh)
        }
      }
    }
  }

  if (allowed) {
    if (verifiedAllowedPaths.size > 4000) verifiedAllowedPaths.clear()
    verifiedAllowedPaths.set(norm, now + VERIFIED_PATH_TTL_MS)
  }
  return allowed
}

async function statFileAsync(filePath: string): Promise<fs.Stats | null> {
  try {
    const stats = await fs.promises.stat(filePath)
    return stats.isFile() ? stats : null
  } catch {
    return null
  }
}

export function filePathFromAtlasMediaUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    const encoded = parsed.searchParams.get('p')
    if (!encoded) return null
    return path.resolve(encoded) // `searchParams` já decodificou; repetir quebra nomes com "%"
  } catch {
    return null
  }
}

function mediaContentType(filePath: string): string {
  return MEDIA_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
}

function streamBody(nodeStream: Readable): NonNullable<ConstructorParameters<typeof Response>[0]> {
  return Readable.toWeb(nodeStream) as unknown as NonNullable<ConstructorParameters<typeof Response>[0]>
}

function serveLocalFile(filePath: string, size: number, request: Request, cacheControl?: string): Response {
  const type = mediaContentType(filePath)
  const range = parseByteRange(request.headers.get('range'), size)
  if (!range) {
    const headers: Record<string, string> = {
      'Content-Type': type,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
    }
    if (cacheControl) headers['Cache-Control'] = cacheControl
    return new Response(streamBody(fs.createReadStream(filePath)), {
      status: 200,
      headers,
    })
  }
  const headers: Record<string, string> = {
    'Content-Type': type,
    'Content-Length': String(range.end - range.start + 1),
    'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
    'Accept-Ranges': 'bytes',
  }
  if (cacheControl) headers['Cache-Control'] = cacheControl
  return new Response(streamBody(fs.createReadStream(filePath, { start: range.start, end: range.end })), {
    status: 206,
    headers,
  })
}

export function registerAtlasMediaProtocol() {
  if (atlasMediaProtocolRegistered) return
  protocol.handle(ATLAS_MEDIA_SCHEME, async (request) => {
    const filePath = filePathFromAtlasMediaUrl(request.url)
    const stats = filePath ? await statFileAsync(filePath) : null
    if (!filePath || !stats || !isAllowedMediaPath(filePath)) {
      return new Response('Not found', { status: 404 })
    }
    const width = parseThumbWidth(new URL(request.url).searchParams.get('w'))
    if (width && THUMB_ELIGIBLE_EXT.has(path.extname(filePath).toLowerCase())) {
      const thumb = await getImageThumbnail(filePath, stats, width)
      const thumbStats = thumb ? await statFileAsync(thumb) : null
      if (thumb && thumbStats) {
        return serveLocalFile(thumb, thumbStats.size, request, 'private, max-age=3600')
      }
    }
    try {
      return serveLocalFile(filePath, stats.size, request, 'private, max-age=300')
    } catch {
      return net.fetch(pathToFileURL(filePath).href)
    }
  })
  atlasMediaProtocolRegistered = true
}
