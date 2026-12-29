import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '../../db/database'
import { getUserDataPath } from '../../paths'
import { projectRepository } from '../../repositories/projectRepository'
import { canLinkProductionFlow, readProductionFlowLink, readProductionPrimaryThumbnail } from '../../repositories/productionCenterRepository'
import { flowStudioRepository } from '../../repositories/flowStudioRepository'
import { scanFolderForReferenceTags } from '../flow/flowFolderSync'
import { sameLipSyncFolder } from '../../../shared/lipSyncRefs'
import { normalizeFlowTagName } from '../../../shared/flowStudio'
import { previewMontageCovers, type MontageCover } from './previewMontageCover'
import type { Project } from '../../../shared/types'
import type { ProjectCatalogCover, ProjectCatalogCoverKind, ProjectCatalogCovers } from '../../../shared/projectCatalogCover'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const THUMB_NAMES = new Set(['thumb', 'thumbs', 'thumbnail', 'thumbnails', 'miniatura', 'miniaturas'])
const MAX_BYTES = 50 * 1024 * 1024
const MAX_PREVIEW_CHARS = 12 * 1024 * 1024
const MAX_BATCH = 24
const MAX_CANDIDATES = 16

type Candidate = { filePath: string; kind: ProjectCatalogCoverKind }
type Preview = (filePath: string) => Promise<string | null>
type ReferenceRow = { local_path: string; tag_key: string | null; name: string; ref_type: string; origin: string; approval_status: string }
const previewCache = new Map<string, { signature: string; url: string }>()
let previewChars = 0

function localPath(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && path.isAbsolute(value) && !/^[\\/]{2}/.test(value)
}
function normalizedPath(value: string) { return path.resolve(value).replace(/\\/g, '/').toLowerCase() }
function imageFile(value: unknown): value is string {
  return localPath(value) && IMAGE_EXTENSIONS.has(path.extname(value).toLowerCase())
}
export function isReadableProjectImage(filePath: unknown): filePath is string {
  if (!imageFile(filePath)) return false
  try { const stat = fs.lstatSync(filePath); return stat.isFile() && stat.size > 0 && stat.size <= MAX_BYTES }
  catch { return false }
}
const readableImage = isReadableProjectImage
function readDirectory(dir: string): fs.Dirent[] {
  if (!localPath(dir)) return []
  try { return fs.lstatSync(dir).isDirectory() ? fs.readdirSync(dir, { withFileTypes: true }) : [] }
  catch { return [] }
}
const normalizedName = (name: string) => normalizeFlowTagName(name).replace(/-/g, '_')
function visualKind(name: string | null | undefined): ProjectCatalogCoverKind | null {
  const key = normalizedName(name ?? '')
  const tokens = key.split('_')
  if (tokens.some(t => ['cenario','scenario','backdrop','palco','stage','ambiente','set'].includes(t))) return 'scenario'
  if (tokens.some(t => ['figurino','roupa','roupas','outfit','wardrobe','vestuario','costume'].includes(t))) return 'outfit'
  if (tokens.some(t => ['cantor','cantora','singer','vocalista'].includes(t))) return 'singer'
  return null
}
function thumbnailName(name: string) {
  return normalizedName(path.basename(name, path.extname(name))).split('_').some(t => THUMB_NAMES.has(t))
}

/** Only the bound folder and named thumbnail subfolders; never walk another project or arbitrary trees. */
function folderThumbnails(root: string | null): string[] {
  if (!localPath(root)) return []
  const entries = readDirectory(root)
  const found: { filePath: string; score: number; mtime: number }[] = []
  function collect(dir: string, list: fs.Dirent[], dedicated: boolean) {
    for (const item of list) {
      if (!item.isFile() || item.name.startsWith('.') || !IMAGE_EXTENSIONS.has(path.extname(item.name).toLowerCase())) continue
      if (!dedicated && !thumbnailName(item.name)) continue
      const filePath = path.join(dir, item.name)
      if (!readableImage(filePath)) continue
      try {
        const stem = normalizedName(path.basename(item.name, path.extname(item.name)))
        const explicit = stem.split('_').includes('final') || THUMB_NAMES.has(stem)
        found.push({ filePath, score: explicit ? 2 : dedicated ? 1 : 0, mtime: fs.statSync(filePath).mtimeMs })
      } catch { /* an image may have just been removed */ }
    }
  }
  collect(root, entries, false)
  for (const sub of entries) {
    if (!sub.isDirectory()) continue
    const dir = path.join(root, sub.name)
    if (THUMB_NAMES.has(normalizedName(sub.name))) collect(dir, readDirectory(dir), true)
    if (normalizedName(sub.name) === 'materiais') {
      for (const item of readDirectory(dir)) if (item.isDirectory() && THUMB_NAMES.has(normalizedName(item.name))) {
        const thumbDir = path.join(dir, item.name)
        collect(thumbDir, readDirectory(thumbDir), true)
      }
    }
  }
  return found.sort((a,b) => b.score-a.score || b.mtime-a.mtime || a.filePath.localeCompare(b.filePath)).map(x=>x.filePath).slice(0,MAX_CANDIDATES)
}

/** Verifica se a pasta vinculada já contém um arquivo de thumbnail legível. */
export function hasProjectFolderThumbnail(root: string | null): boolean {
  return folderThumbnails(root).length > 0
}

function linkedFlow(project: Project, getFlowProjects: () => Project[]): string | null {
  const linked = readProductionFlowLink(project.id)
  if (linked) return linked
  // Legacy projects may use a separate Flow record with the exact same folder.
  // Never match by project name or artist, and never borrow an already owned Flow.
  if (!project.projectFolderPath) return null
  const matching = getFlowProjects().filter(f => sameLipSyncFolder(f.projectFolderPath, project.projectFolderPath))
  return matching.length === 1 && canLinkProductionFlow(project.id, matching[0].id) ? matching[0].id : null
}

function referenceCandidates(project: Project, flowId: string | null): Candidate[] {
  const ids = [...new Set([...(flowId ? [flowId] : []), project.id])]
  const registered: ReferenceRow[] = []
  for (const id of ids) {
    // Only metadata: listProjectImages hashes originals and is unnecessarily expensive here.
    registered.push(...getDb().prepare(
      'SELECT local_path,tag_key,name,ref_type,origin,approval_status FROM flow_images_meta WHERE project_id = ? ORDER BY created_at ASC',
    ).all(id) as ReferenceRow[])
  }
  const rejected = new Set(registered.filter(r=>r.approval_status === 'rejected' && imageFile(r.local_path)).map(r=>normalizedPath(r.local_path)))
  const candidates: Candidate[] = []
  const add = (filePath: unknown, kind: ProjectCatalogCoverKind | null) => {
    if (kind && imageFile(filePath) && !rejected.has(normalizedPath(filePath))) candidates.push({ filePath, kind })
  }
  for (const id of ids) {
    for (const tag of flowStudioRepository.listTags(id)) {
      const kind = visualKind(tag.normalizedName) ?? visualKind(tag.name)
      for (const filePath of tag.imagePaths) add(filePath, kind)
    }
  }
  for (const row of registered) {
    if (row.approval_status === 'rejected' || !['flow_tag','project_folder'].includes(row.origin)) continue
    add(row.local_path, visualKind(row.tag_key) ?? visualKind(row.name) ?? visualKind(row.ref_type))
  }
  // The local folder scanner already recognises [cenario], roupa, cantor, etc.
  if (localPath(project.projectFolderPath) && readDirectory(project.projectFolderPath).length) {
    const tags = scanFolderForReferenceTags(project.projectFolderPath, ['figurino','roupa','outfit','wardrobe','vestuario','cantora','scenario'])
    for (const [tag, files] of tags) for (const filePath of files) add(filePath, visualKind(tag))
  }
  // A project-specific active singer scene often already shows the costume.
  // Do not use the artist's global avatar or a different project.
  const lipSync = getDb().prepare(
    "SELECT image_path FROM lipsync_refs WHERE project_id = ? AND COALESCE(NULLIF(TRIM(subject),''),'singer') = 'singer' AND COALESCE(NULLIF(TRIM(status),''),'active') = 'active' ORDER BY sort_order ASC, created_at ASC LIMIT 8",
  ).all(project.id) as {image_path:string}[]
  for (const row of lipSync) add(row.image_path, 'singer')
  const order: Record<ProjectCatalogCoverKind, number> = {thumbnail:0,scene:1,scenario:2,outfit:3,singer:4}
  return candidates.sort((a,b)=>order[a.kind]-order[b.kind])
}

async function previewLocalImage(filePath: string): Promise<string | null> {
  if (!readableImage(filePath)) return null
  try {
    const stat = await fs.promises.stat(filePath)
    const key = normalizedPath(filePath), signature = stat.mtimeMs+':'+stat.size
    const cached = previewCache.get(key)
    if (cached?.signature === signature) {
      previewCache.delete(key); previewCache.set(key,cached)
      return cached.url
    }
    const buffer = await fs.promises.readFile(filePath)
    if (buffer.length <= 0 || buffer.length > MAX_BYTES) return null
    const { nativeImage } = await import('electron')
    const image = nativeImage.createFromBuffer(buffer)
    const {width,height} = image.getSize()
    if (image.isEmpty() || width<=0 || height<=0) return null
    const output = image.resize(width>=height ? {width:Math.min(width,480)} : {height:Math.min(height,480)}).toJPEG(82)
    if (!output.length) return null
    const url = 'data:image/jpeg;base64,'+output.toString('base64')
    if (cached) { previewCache.delete(key); previewChars -= cached.url.length }
    previewCache.set(key,{signature,url}); previewChars += url.length
    for (const [old,value] of previewCache) {
      if (previewChars <= MAX_PREVIEW_CHARS) break
      previewCache.delete(old); previewChars -= value.url.length
    }
    return url
  } catch { return null }
}

async function projectCover(project: Project, getFlowProjects: () => Project[], montageCovers: MontageCover[], preview: Preview): Promise<ProjectCatalogCover | null> {
  const seen = new Set<string>()
  async function first(candidates: Candidate[]): Promise<ProjectCatalogCover | null> {
    let attempts=0
    for (const candidate of candidates) {
      if (!readableImage(candidate.filePath)) continue
      const key = normalizedPath(candidate.filePath)
      if (seen.has(key)) continue
      seen.add(key)
      if (++attempts > MAX_CANDIDATES) break
      const url = await preview(candidate.filePath)
      if (url) return {kind:candidate.kind,url}
    }
    return null
  }
  // Published or scheduled thumbnail wins, then the primary artwork from Materials.
  const candidates: Candidate[] = []
  if (project.scheduledVideoId) {
    const row = getDb().prepare('SELECT thumbnail_path FROM channel_videos WHERE id = ? AND project_id = ?').get(project.scheduledVideoId,project.id) as {thumbnail_path:string|null}|undefined
    if (imageFile(row?.thumbnail_path)) candidates.push({kind:'thumbnail',filePath:row.thumbnail_path})
  }
  const primary = readProductionPrimaryThumbnail(project.id)
  if (primary && readableImage(primary.filePath)) {
    if (imageFile(primary.previewPath)) candidates.push({kind:'thumbnail',filePath:primary.previewPath})
    candidates.push({kind:'thumbnail',filePath:primary.filePath})
  }
  const registeredThumb = await first(candidates)
  if (registeredThumb) return registeredThumb
  const folderThumb = await first(folderThumbnails(project.projectFolderPath).map(filePath=>({kind:'thumbnail',filePath})))
  if (folderThumb) return folderThumb
  // Without a thumbnail, the project's own Atlas Preview montage tells one video from another.
  const montage = await first(montageCovers)
  if (montage) return montage
  return first(referenceCandidates(project,linkedFlow(project,getFlowProjects)))
}

/** Resolve o melhor arquivo de imagem local do projeto (sem gerar preview base64). */
export function resolveProjectCoverFilePath(projectId: string): string | null {
  const project = projectRepository.get(projectId)
  if (!project || project.workspace === 'flow') return null
  const seen = new Set<string>()
  const pickFirst = (candidates: Candidate[]): string | null => {
    for (const candidate of candidates) {
      if (!readableImage(candidate.filePath)) continue
      const key = normalizedPath(candidate.filePath)
      if (seen.has(key)) continue
      seen.add(key)
      return candidate.filePath
    }
    return null
  }
  const direct: Candidate[] = []
  if (project.scheduledVideoId) {
    const row = getDb()
      .prepare('SELECT thumbnail_path FROM channel_videos WHERE id = ? AND project_id = ?')
      .get(project.scheduledVideoId, project.id) as { thumbnail_path: string | null } | undefined
    if (imageFile(row?.thumbnail_path)) direct.push({ kind: 'thumbnail', filePath: row.thumbnail_path })
  }
  const primary = readProductionPrimaryThumbnail(project.id)
  if (primary && readableImage(primary.filePath)) {
    direct.push({ kind: 'thumbnail', filePath: primary.filePath })
  }
  const fromDirect = pickFirst(direct)
  if (fromDirect) return fromDirect
  const fromFolder = pickFirst(folderThumbnails(project.projectFolderPath).map((filePath) => ({ kind: 'thumbnail', filePath })))
  if (fromFolder) return fromFolder
  const montages = previewMontageCovers(path.join(getUserDataPath(), 'atlas-preview'))
  const fromMontage = pickFirst(montages.get(project.id) ?? [])
  if (fromMontage) return fromMontage
  const flowProjects = projectRepository.list({ workspace: 'flow' })
  return pickFirst(referenceCandidates(project, linkedFlow(project, () => flowProjects)))
}

/** Retrieve only the requested catalogue IDs, in bounded batches, without mutating production or Flow. */
export async function getProjectCatalogCovers(ids: string[], preview: Preview = previewLocalImage): Promise<ProjectCatalogCovers> {
  if (!Array.isArray(ids) || ids.length>MAX_BATCH || ids.some(id=>typeof id!=='string'||!id.trim()||id.length>128)) throw new Error('Selecione até 24 projetos do catálogo.')
  let flowProjects: Project[] | undefined
  const getFlowProjects = () => flowProjects ??= projectRepository.list({workspace:'flow'})
  const montages = previewMontageCovers(path.join(getUserDataPath(),'atlas-preview'))
  const entries: [string,ProjectCatalogCover|null][] = []
  // Sequential async reads/decodes avoid a burst of large images on the main process.
  for (const id of new Set(ids)) {
    try {
      const project=projectRepository.get(id)
      entries.push([id,project && project.workspace!=='flow' ? await projectCover(project,getFlowProjects,montages.get(id) ?? [],preview) : null])
    } catch { entries.push([id,null]) }
  }
  return Object.fromEntries(entries)
}
