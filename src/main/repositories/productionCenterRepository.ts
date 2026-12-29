import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { getDb, requestDatabasePersistSoon } from '../db/database'
import { getUserDataPath } from '../paths'
import { projectRepository } from './projectRepository'
import { previewEditorIdsForMusic } from '../services/atlasPreview/previewEditorLink'
import { channelRepository } from './channelRepository'
import { importChannelImage } from '../services/storage/channelMedia'
import { localImageThumbUrl } from '../services/media/localImageUrl'
import { sanitizeWindowsFolderName } from '../services/storage/projectFolders'
import { logger } from '../services/logging/logger'
import { emptyProductionCenter, normalizeProductionConversationUrl, detectProductionProvider, nextArtworkSelection, removeProductionArtwork, namedProjectArtworkKind,
  type ProductionCenterData, type ProductionCenterSnapshot, type ProductionCenterAction, type ProductionPublicationDraft, type ProductionArtwork, type ProductionArtworkKind, type ProductionEditorCandidate } from '../../shared/productionCenter'
import { youtubeVideoId } from '../../shared/releasePackage'
import type { Project } from '../../shared/types'
import { sameLipSyncFolder } from '../../shared/lipSyncRefs'

const KEY = 'production_center:v1:'
const EDITOR_FLOW_LINK = 'editor_atlas_flow_v1:link:'
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const MAX_ARTWORKS = 100
const MAX_FILE_BYTES = 50 * 1024 * 1024
const clean = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : ''
function requireMusicProject(id: string): Project {
  const p = projectRepository.get(id)
  if (!p || p.workspace === 'flow') throw new Error('Projeto musical não encontrado.')
  return p
}
function readSetting(key: string): string | null {
  return (getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
}
function readData(id: string): ProductionCenterData {
  const row = readSetting(KEY + id)
  if (!row) return emptyProductionCenter()
  const data = JSON.parse(row) as ProductionCenterData
  return { ...emptyProductionCenter(), ...data }
}
/** Lightweight read for catalogue covers; do not build the full production snapshot. */
export function readProductionPrimaryThumbnail(id: string): ProductionArtwork | null {
  try {
    const data = readData(id)
    return data.artworks.find(a => a.kind === 'thumbnail' && a.id === data.primaryThumbnailId) ?? null
  } catch {
    return null
  }
}
function save(id: string, data: ProductionCenterData): void {
  getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(KEY + id, JSON.stringify(data))
  if (!requestDatabasePersistSoon()) getDb().persist()
}
type EditorRow = { id:string; name:string; timeline_version:number|null; updated_at:string; last_export_path:string|null; channel_id:string|null; music_project_id:string|null }
const EDITOR_COLUMNS = 'SELECT id,name,timeline_version,updated_at,last_export_path,channel_id,music_project_id FROM editor_projects'
const editorCandidate = (r: EditorRow): ProductionEditorCandidate => ({ id:r.id, name:r.name, timelineVersion:r.timeline_version ?? 1, updatedAt:r.updated_at, exported:Boolean(r.last_export_path && fs.existsSync(r.last_export_path)) })
/** Só o vínculo gravado: decide também a posse do Flow. */
function linkedEditorsFor(id: string): ProductionEditorCandidate[] {
  return (getDb().prepare(EDITOR_COLUMNS + ' WHERE music_project_id = ? ORDER BY updated_at DESC').all(id) as EditorRow[]).map(editorCandidate)
}
/** Montagens que a tela mostra no projeto: as vinculadas, as entregues pelo Atlas Preview para esta música
 * e as avulsas com o nome exato dela no mesmo cantor. Só leitura: não grava vínculo. */
function montagesFor(p: Project): ProductionEditorCandidate[] {
  const delivered = new Set(previewEditorIdsForMusic(p.id)), key = (name: string) => name.trim().toLocaleLowerCase()
  const uniqueName = Boolean(p.channelId) && projectRepository.list({ projectType:'music' }).filter(m => m.workspace !== 'flow' && m.channelId === p.channelId && key(m.name) === key(p.name)).length === 1
  return (getDb().prepare(EDITOR_COLUMNS + ' ORDER BY updated_at DESC').all() as EditorRow[]).filter(r =>
    r.music_project_id === p.id
    || (delivered.has(r.id) && (!p.channelId || !r.channel_id || r.channel_id === p.channelId))
    || (uniqueName && !r.music_project_id && r.channel_id === p.channelId && key(r.name) === key(p.name))).map(editorCandidate)
}
function nativeEditorLinks(id: string): string[] {
  return [...new Set(linkedEditorsFor(id).flatMap(e => {
    const raw = readSetting(EDITOR_FLOW_LINK + e.id)
    if (!raw) return []
    try { const link = JSON.parse(raw); return typeof link === 'string' && projectRepository.get(link)?.workspace === 'flow' ? [link] : [] } catch { return [] }
  }))]
}
function compatible(p: Project, flow: Project): boolean {
  return flow.workspace === 'flow' && (!p.channelId || !flow.channelId || p.channelId === flow.channelId)
}
/** A linked Flow must not silently become another singer's or another production's workspace. */
function otherOwner(musicId: string, flowId: string): boolean {
  const rows = getDb().prepare('SELECT key,value FROM app_settings WHERE key LIKE ? OR key LIKE ?').all(KEY + '%', EDITOR_FLOW_LINK + '%') as {key:string;value:string}[]
  const editorIds = new Set(linkedEditorsFor(musicId).map(e => e.id))
  for (const row of rows) {
    try {
      if (row.key.startsWith(KEY) && row.key !== KEY + musicId && JSON.parse(row.value).flowProjectId === flowId && projectRepository.get(row.key.slice(KEY.length))) return true
      if (row.key.startsWith(EDITOR_FLOW_LINK) && !editorIds.has(row.key.slice(EDITOR_FLOW_LINK.length)) && JSON.parse(row.value) === flowId) {
        const found = getDb().prepare('SELECT music_project_id FROM editor_projects WHERE id = ?').get(row.key.slice(EDITOR_FLOW_LINK.length)) as { music_project_id:string|null }|undefined
        if (found && found.music_project_id !== musicId) return true
      }
    } catch { /* an unrelated malformed legacy setting is not a binding */ }
  }
  return false
}
export function readProductionFlowLink(id: string): string | null {
  const p = projectRepository.get(id)
  if (!p || p.workspace === 'flow') return null
  const data = readData(id), existing = nativeEditorLinks(id)
  if (existing.length > 1 || (data.flowProjectId && existing.length && !existing.includes(data.flowProjectId))) return null
  const link = data.flowProjectId ?? existing[0]
  if (!link) return null
  const flow = projectRepository.get(link)
  return flow && compatible(p, flow) && !otherOwner(id, link) ? link : null
}
export function canLinkProductionFlow(id: string, flowId: string): boolean {
  const p = projectRepository.get(id), flow = projectRepository.get(flowId)
  if (!p || p.workspace === 'flow' || !flow || !compatible(p,flow) || otherOwner(id,flowId)) return false
  const explicit = readData(id).flowProjectId
  return (!explicit || !projectRepository.get(explicit) || explicit === flowId) && nativeEditorLinks(id).every(link => link === flowId)
}
/**
 * Resolve only Flow records with live activity. Direct and explicit/editor links win;
 * legacy folders are used only when unique on both sides, with the same ownership
 * and channel checks as a production link. This never writes or creates a link.
 * Avoid full production snapshots, file scans and a database round-trip per card.
 */
export function readCatalogFlowOwners(flowIds: readonly string[]): Map<string, string> {
  const owners = new Map<string, string>()
  if (!flowIds.length) return owners
  const activeIds = new Set(flowIds)
  type CatalogLinkProject = { id:string; workspace:string|null; folder_path:string|null }
  const projects = getDb().prepare("SELECT id,workspace,folder_path FROM projects WHERE project_type = 'music'").all() as CatalogLinkProject[]
  const byId = new Map(projects.map(p => [p.id,p]))
  const music = projects.filter(p => p.workspace !== 'flow')
  const flow = projects.filter(p => p.workspace === 'flow')
  const claims = new Map<string, Set<string | null>>()
  const addClaim = (flowId: unknown, musicId: string | null) => {
    if (typeof flowId !== 'string' || !activeIds.has(flowId)) return
    let ids = claims.get(flowId)
    if (!ids) { ids = new Set(); claims.set(flowId, ids) }
    ids.add(musicId)
  }
  const rows = getDb().prepare('SELECT key,value FROM app_settings WHERE key LIKE ? OR key LIKE ?').all(KEY + '%', EDITOR_FLOW_LINK + '%') as {key:string;value:string}[]
  const editors = getDb().prepare('SELECT id,music_project_id FROM editor_projects').all() as {id:string;music_project_id:string|null}[]
  const editorsById = new Map(editors.map(e=>[e.id,e.music_project_id]))
  for (const row of rows) {
    try {
      const data = JSON.parse(row.value)
      if (row.key.startsWith(KEY)) {
        const id = row.key.slice(KEY.length)
        if (byId.has(id)) addClaim(data?.flowProjectId, id)
      } else if (row.key.startsWith(EDITOR_FLOW_LINK)) {
        const id = row.key.slice(EDITOR_FLOW_LINK.length)
        if (editorsById.has(id)) addClaim(data, editorsById.get(id) ?? null)
      }
    } catch { /* unrelated malformed historical settings do not identify an owner */ }
  }
  for (const id of activeIds) {
    const p = byId.get(id)
    if (!p) continue
    if (p.workspace !== 'flow') { owners.set(id,id); continue }
    const explicit = claims.get(id)
    if (explicit?.size) {
      const owner = explicit.size === 1 ? [...explicit][0] : null
      try { if (owner && readProductionFlowLink(owner) === id) owners.set(id,owner) } catch { /* malformed binding is not ownership */ }
      continue
    }
    if (!p.folder_path) continue
    const matchingMusic = music.filter(m=>sameLipSyncFolder(m.folder_path,p.folder_path))
    const matchingFlow = flow.filter(f=>sameLipSyncFolder(f.folder_path,p.folder_path))
    try {
      if (matchingMusic.length === 1 && matchingFlow.length === 1 && canLinkProductionFlow(matchingMusic[0]!.id,id)) {
        owners.set(id,matchingMusic[0]!.id)
      }
    } catch { /* fail closed on an invalid binding */ }
  }
  return owners
}

export function assertProductionFlowCanCreate(id: string): void {
  const p = requireMusicProject(id)
  if (readProductionFlowLink(id)) throw new Error('Esta produção já tem um Atlas Flow vinculado.')
  const stored = readData(id).flowProjectId
  if ((stored && projectRepository.get(stored)) || nativeEditorLinks(id).length) throw new Error('Há vínculos do Flow em conflito. Revise os projetos existentes antes de criar outro.')
  const normalized = (value:string) => path.resolve(value).replace(/\\/g,'/').toLowerCase()
  if(p.projectFolderPath && projectRepository.list({workspace:'flow'}).some(f=>f.projectFolderPath&&normalized(f.projectFolderPath)===normalized(p.projectFolderPath!))) throw new Error('Já existe um projeto Flow nesta pasta. Selecione o projeto existente.')
}
function materialView(a: ProductionArtwork) {
  const exists = fs.existsSync(a.filePath)
  return { ...a, exists, previewUrl: exists ? localImageThumbUrl(a.previewPath, 640) : null }
}
/** As plataformas recusam a mesma capa em dois lançamentos. Compara o conteúdo do arquivo, não o nome. */
function coversUsedElsewhere(id: string, artworks: readonly ProductionArtwork[]): Map<string, string> {
  const own = new Set(artworks.filter(a => a.kind === 'cover').map(a => a.sha256)), used = new Map<string, string>()
  if (!own.size) return used
  const rows = getDb().prepare('SELECT key,value FROM app_settings WHERE key LIKE ? AND key <> ?').all(KEY + '%', KEY + id) as {key:string;value:string}[]
  for (const row of rows) {
    try {
      for (const a of (JSON.parse(row.value) as ProductionCenterData).artworks ?? []) {
        if (a.kind !== 'cover' || !own.has(a.sha256) || used.has(a.sha256)) continue
        const other = projectRepository.get(row.key.slice(KEY.length))
        if (other) used.set(a.sha256, other.name)
      }
    } catch { /* um cadastro antigo ilegível não prova repetição */ }
  }
  return used
}
function snapshot(id: string): ProductionCenterSnapshot {
  const p = requireMusicProject(id), data = readData(id), linked = readProductionFlowLink(id), editors = montagesFor(p), reused = coversUsedElsewhere(id, data.artworks)
  const flowProject = linked ? projectRepository.get(linked) : null
  const editorLinks = nativeEditorLinks(id)
  const flowCandidates = projectRepository.list({ workspace:'flow' }).map(f => ({
    id:f.id, name:f.name, channelName:f.channelName ?? null, folder:f.projectFolderPath,
    compatible:compatible(p,f) && !otherOwner(id,f.id) && (!editorLinks.length || editorLinks.every(link => link === f.id)) && (!data.flowProjectId || !projectRepository.get(data.flowProjectId) || data.flowProjectId === f.id),
  }))
  const countRows = flowProject ? getDb().prepare('SELECT mode,status,COUNT(*) AS n FROM flow_video_scenes WHERE project_id = ? AND (deleted_at IS NULL OR deleted_at = ?) GROUP BY mode,status').all(flowProject.id, '') as {mode:string;status:string;n:number}[] : []
  const sum = (predicate: (r: typeof countRows[number])=>boolean) => countRows.filter(predicate).reduce((s,r)=>s+Number(r.n),0)
  const flow = flowProject ? { id:flowProject.id, name:flowProject.name, total:sum(()=>true), images:sum(r=>r.mode==='image_only'), videos:sum(r=>r.mode!=='image_only'), completed:sum(r=>r.status==='completed'), active:sum(r=>['queued','generating_image','generating_video'].includes(r.status)), failed:sum(r=>r.status==='failed'), waitingApproval:sum(r=>r.status==='waiting_image_approval'), paused:flowProject.flowStatus==='paused' } : null
  const convs = getDb().prepare('SELECT id,title,updated_at FROM chat_conversations WHERE project_id = ? ORDER BY updated_at DESC').all(id) as {id:string;title:string;updated_at:string}[]
  const lipsync = getDb().prepare("SELECT COUNT(*) AS n FROM lipsync_refs WHERE project_id = ? AND COALESCE(NULLIF(TRIM(status),''),'active') = 'active'").get(id) as {n:number}
  const folderChoices = Object.fromEntries(Object.entries(data.folderChoices ?? {}).filter(([, choice]) => fs.existsSync(choice.filePath)))
  return { projectId:id, data:{ ...data, folderChoices, flowProjectId:linked, editorProjectId:editors.some(e=>e.id===data.editorProjectId)?data.editorProjectId:null, artworks:data.artworks.map(a => { const reusedIn = a.kind === 'cover' ? reused.get(a.sha256) : undefined; return { ...materialView(a), ...(reusedIn ? { reusedIn } : {}) } }) }, flow, flowCandidates, editors, conversations:convs.map(c=>({id:c.id,title:c.title,updatedAt:c.updated_at})), lipsyncCount:Number(lipsync.n) }
}
const fileSha256 = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
/** Deixa a arte principal na raiz da pasta da música. Só troca ou apaga a cópia que o próprio Atlas criou e ninguém editou. */
function saveChoiceToFolder(id: string, data: ProductionCenterData, kind: ProductionArtworkKind): ProductionCenterData {
  const project = requireMusicProject(id), folder = project.projectFolderPath
  const art = data.artworks.find(a => a.kind === kind && a.id === (kind === 'thumbnail' ? data.primaryThumbnailId : data.primaryCoverId))
  if (!art || !folder || !project.folderExists || !path.isAbsolute(folder) || /^[\\/]{2}/.test(folder)) return data
  try {
    const previous = data.folderChoices?.[kind], same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
    const replaceable = previous?.owned && same(path.dirname(previous.filePath), folder) && fs.existsSync(previous.filePath) && fileSha256(previous.filePath) === previous.sha256 ? previous.filePath : null
    const present = fs.readdirSync(folder, { withFileTypes: true }).filter(e => e.isFile() && IMAGE_EXTENSIONS.has(path.extname(e.name).toLowerCase())).map(e => path.join(folder, e.name))
      .find(file => fs.statSync(file).size === art.bytes && fileSha256(file) === art.sha256)
    let filePath = present
    if (!filePath) {
      const base = `${sanitizeWindowsFolderName(project.name)} - ${kind === 'thumbnail' ? 'thumb' : 'capa'}`, ext = path.extname(art.filePath)
      for (let n = 1; !filePath; n++) {
        const candidate = path.join(folder, base + (n > 1 ? ` (${n})` : '') + ext)
        if (!fs.existsSync(candidate) || (replaceable && same(candidate, replaceable))) filePath = candidate
      }
      const staging = path.join(folder, `.atlas-${randomUUID()}.part`)
      try { fs.copyFileSync(art.filePath, staging, fs.constants.COPYFILE_EXCL); fs.renameSync(staging, filePath) } finally { fs.rmSync(staging, { force: true }) }
    }
    if (replaceable && !same(replaceable, filePath)) fs.rmSync(replaceable, { force: true })
    const owned = !present || Boolean(replaceable && same(replaceable, present))
    return { ...data, folderChoices: { ...data.folderChoices, [kind]: { artworkId: art.id, filePath, sha256: art.sha256, owned } } }
  } catch (error) {
    // A escolha continua valendo; a tela mostra que a cópia falta e permite tentar de novo.
    logger.warn('production.folder_choice_failed', { projectId: id, kind, error: error instanceof Error ? error.message : String(error) })
    return data
  }
}
/** Narrow canonical publication mutation for the authenticated Neural bridge. No broad
 * snapshot, Flow candidate enumeration, thumbnail import, or external publication. */
function savePublicationDraft(id: string, publication: ProductionPublicationDraft): void {
  // Project authorization is the caller's responsibility, just as for mutate().
  const row = getDb().prepare('SELECT workspace, project_type FROM projects WHERE id = ?').get(id)
  if (!row || row.workspace === 'flow' || row.project_type !== 'music') throw new Error('Projeto musical não encontrado.')
  const data = readData(id)
  save(id, { ...data, publication: normalizePublicationDraft(publication) })
}
function normalizePublicationDraft(publication: ProductionPublicationDraft): ProductionPublicationDraft {
  const rawYoutubeUrl = clean(publication?.youtubeUrl, 300)
  const ytId = rawYoutubeUrl ? youtubeVideoId(rawYoutubeUrl) : null
  return {
    title: clean(publication?.title, 250),
    description: clean(publication?.description, 30000),
    tags: clean(publication?.tags, 5000),
    notes: clean(publication?.notes, 20000),
    ...(ytId ? { youtubeUrl: `https://www.youtube.com/watch?v=${ytId}` } : {}),
  }
}
function mutate(id: string, action: ProductionCenterAction): ProductionCenterSnapshot {
  requireMusicProject(id)
  let data = readData(id)
  switch (action.kind) {
    case 'link_flow': {
      const flow = projectRepository.get(action.flowProjectId)
      if (!flow || !canLinkProductionFlow(id,flow.id)) throw new Error('Este projeto do Flow pertence a outra produção ou artista.')
      const already = readProductionFlowLink(id)
      if (already && already !== flow.id) throw new Error('Já existe um Flow vinculado a esta produção. Preserve o projeto ativo.')
      const existing = nativeEditorLinks(id)
      if (existing.length && existing.some(link => link !== flow.id)) throw new Error('O Editor já está vinculado a um Flow diferente. Preserve o vínculo existente.')
      data = { ...data, flowProjectId:flow.id }; break
    }
    case 'choose_editor':
      if (!montagesFor(requireMusicProject(id)).some(e=>e.id===action.editorProjectId)) throw new Error('Montagem não pertence ao projeto.')
      data = { ...data, editorProjectId:action.editorProjectId }; break
    case 'add_conversation': {
      const url = normalizeProductionConversationUrl(action.url)
      const name = clean(action.name,180)
      if (!name) throw new Error('Dê um nome à conversa.')
      if (data.conversationLinks.some(c=>c.url===url)) throw new Error('Esta conversa já está vinculada.')
      if (data.conversationLinks.length>=100) throw new Error('Limite de 100 links por projeto.')
      data = { ...data, conversationLinks:[...data.conversationLinks,{id:randomUUID(),name,url,provider:clean(action.provider,60)||detectProductionProvider(url),createdAt:new Date().toISOString()}] }; break
    }
    case 'remove_conversation':
      if (!data.conversationLinks.some(c=>c.id===action.id)) throw new Error('Conversa não pertence ao projeto.')
      data = { ...data, conversationLinks:data.conversationLinks.filter(c=>c.id!==action.id) }; break
    case 'select_artwork': data = nextArtworkSelection(data, action.id); data = saveChoiceToFolder(id, data, data.artworks.find(a=>a.id===action.id)!.kind); break
    case 'remove_artwork': data = removeProductionArtwork(data,action.id); break
    case 'save_publication': data = { ...data, publication: normalizePublicationDraft(action.publication) }; break
    default: throw new Error('Ação desconhecida.')
  }
  save(id,data)
  return snapshot(id)
}
/** Copy manual selections and exact-name project images, with unique filenames. The originals stay untouched. */
const importing = new Set<string>()
async function importArtworksInternal(id: string, kind: ProductionArtworkKind, paths: string[], automaticFolder?: string): Promise<ProductionCenterSnapshot> {
  const p = requireMusicProject(id)
  if (kind !== 'thumbnail' && kind !== 'cover') throw new Error('Tipo de arte inválido.')
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > 30) throw new Error('Selecione até 30 imagens por vez.')
  if (importing.has(id)) throw new Error('Já existe uma importação neste projeto.')
  importing.add(id)
  try {
    const { nativeImage } = await import('electron')
    const storage = path.join(getUserDataPath(),'project-materials',p.id)
    const root = p.projectFolderPath && p.folderExists ? path.join(p.projectFolderPath,'Materiais') : path.join(storage,'originais')
    const dest = path.join(root,kind==='thumbnail'?'Thumbnails':'SomVibe')
    const previews = path.join(storage,'previews')
    // Validate all selections before writing to avoid silently importing only part of a batch.
    const validated: {source:string; bytes:number; width:number; height:number; sha256:string; ext:string; preview:Buffer}[] = []
    for (const source of [...new Set(paths)]) {
      if (typeof source !== 'string' || !path.isAbsolute(source) || /^[\\/]{2}/.test(source)) throw new Error('Selecione arquivos de imagem locais.')
      const ext = path.extname(source).toLowerCase()
      if (!IMAGE_EXTENSIONS.has(ext)) throw new Error('Use PNG, JPG ou WebP.')
      const stat = automaticFolder ? await fs.promises.lstat(source) : await fs.promises.stat(source)
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_FILE_BYTES) throw new Error('Imagem inválida ou maior que 50 MB.')
      const buffer = await fs.promises.readFile(source)
      if (buffer.length > MAX_FILE_BYTES) throw new Error('Imagem maior que 50 MB.')
      const sha256 = createHash('sha256').update(buffer).digest('hex')
      if (automaticFolder) {
        const data = readData(id)
        if (data.dismissedAutoArtworks?.includes(kind+':'+sha256) || data.artworks.some(a=>a.kind===kind&&a.sha256===sha256&&fs.existsSync(a.filePath))) continue
      }
      const img = nativeImage.createFromBuffer(buffer)
      const {width,height} = img.getSize()
      if (img.isEmpty() || width<=0 || height<=0) throw new Error('Não foi possível abrir a imagem: ' + path.basename(source))
      const preview = img.resize(width >= height ? {width:Math.min(640,width)} : {height:Math.min(640,height)}).toJPEG(83)
      validated.push({source,bytes:buffer.length,width,height,sha256,ext,preview})
    }
    const current = readData(id)
    const seen = new Set(current.artworks.filter(a=>a.kind===kind&&fs.existsSync(a.filePath)).map(a=>a.sha256))
    const unique = validated.filter(v=>{if(seen.has(v.sha256))return false;seen.add(v.sha256);return true})
    if (!unique.length || (automaticFolder && requireMusicProject(id).projectFolderPath !== automaticFolder)) return snapshot(id)
    if (current.artworks.length+unique.length>MAX_ARTWORKS) throw new Error('Limite de 100 artes por projeto.')
    await fs.promises.mkdir(dest,{recursive:true}); await fs.promises.mkdir(previews,{recursive:true})
    const added:ProductionArtwork[]=[]
    for (const v of unique) {
      const key = randomUUID(), name = path.basename(v.source)
      const safe = path.basename(name,v.ext).replace(/[^\p{L}\p{N} _.-]/gu,'_').slice(0,90) || 'arte'
      const filePath = path.join(dest,safe+'-'+key.slice(0,8)+v.ext), previewPath = path.join(previews,key+'.jpg')
      // Re-read only once; verify source did not change while importing.
      const content = await fs.promises.readFile(v.source)
      if(createHash('sha256').update(content).digest('hex')!==v.sha256) throw new Error('O arquivo mudou durante a importação. Tente novamente.')
      await fs.promises.writeFile(filePath,content,{flag:'wx'})
      await fs.promises.writeFile(previewPath,v.preview,{flag:'wx'})
      added.push({id:key,kind,name,filePath,width:v.width,height:v.height,bytes:v.bytes,sha256:v.sha256,previewPath,createdAt:new Date().toISOString()})
    }
    const latestProject = requireMusicProject(id)
    if (automaticFolder && latestProject.projectFolderPath !== automaticFolder) return snapshot(id)
    const latest = readData(id)
    if (latest.artworks.length+added.length>MAX_ARTWORKS) throw new Error('Limite de 100 artes por projeto.')
    let data: ProductionCenterData = {...latest,artworks:[...latest.artworks,...added]}
    const becamePrimary = kind==='thumbnail' ? !data.primaryThumbnailId : !data.primaryCoverId
    if(kind==='thumbnail'&&!data.primaryThumbnailId) data.primaryThumbnailId=added[0]?.id??null
    if(kind==='cover'&&!data.primaryCoverId) data.primaryCoverId=added[0]?.id??null
    if(becamePrimary) data=saveChoiceToFolder(id,data,kind)
    save(id,data)
    return snapshot(id)
  } finally { importing.delete(id) }
}
// Keep automatic work single-flight per project and let manual imports wait for it.
const automaticImports = new Map<string, Promise<ProductionCenterSnapshot>>()
async function importArtworks(id: string, kind: ProductionArtworkKind, paths: string[]): Promise<ProductionCenterSnapshot> {
  const pending = automaticImports.get(id)
  if (pending) await pending.catch(()=>undefined)
  return importArtworksInternal(id,kind,paths)
}
function syncPrimaryThumbnailToLinkedCalendarVideo(id: string, currentData?: ProductionCenterData): boolean {
  try {
    const video = channelRepository.getVideoByProjectId(id)
    if (!video || video.publicationKind === 'short') return false
    if (video.thumbnailPath?.trim() && fs.existsSync(video.thumbnailPath)) return false
    const data = currentData ?? readData(id)
    const primary = data.artworks.find(
      (a) => a.kind === 'thumbnail' && a.id === data.primaryThumbnailId && fs.existsSync(a.filePath),
    )
    if (!primary) return false
    let savedPath: string | null = null
    try {
      savedPath = importChannelImage(primary.filePath, video.channelId, `thumb-${video.id}`)
    } catch {
      if (primary.previewPath && fs.existsSync(primary.previewPath)) {
        savedPath = importChannelImage(primary.previewPath, video.channelId, `thumb-${video.id}`)
      }
    }
    if (!savedPath) return false
    return Boolean(channelRepository.updateVideo(video.id, { thumbnailPath: savedPath }))
  } catch {
    return false
  }
}

function syncPublicationTextFromCalendarVideo(
  id: string,
  patch: { title?: string; description?: string; onlyIfEmpty?: boolean },
): boolean {
  try {
    const project = projectRepository.get(id)
    if (!project || project.workspace === 'flow') return false
    const data = readData(id)
    const nextTitle =
      patch.title !== undefined && (!patch.onlyIfEmpty || !data.publication.title.trim())
        ? clean(patch.title, 250)
        : data.publication.title
    const nextDescription =
      patch.description !== undefined && (!patch.onlyIfEmpty || !data.publication.description.trim())
        ? clean(patch.description, 30000)
        : data.publication.description
    if (nextTitle === data.publication.title && nextDescription === data.publication.description) {
      return false
    }
    save(id, {
      ...data,
      publication: {
        ...data.publication,
        title: nextTitle,
        description: nextDescription,
      },
    })
    return true
  } catch {
    return false
  }
}

async function scanNamedArtworks(id: string): Promise<ProductionCenterSnapshot> {
  const project = requireMusicProject(id), folder = project.projectFolderPath
  if (!folder || !project.folderExists || !path.isAbsolute(folder) || /^[\\/]{2}/.test(folder)) {
    syncPrimaryThumbnailToLinkedCalendarVideo(id)
    return snapshot(id)
  }
  const entries = await fs.promises.readdir(folder,{withFileTypes:true}).catch(()=>[])
  // Do not traverse subfolders, follow symlinks or infer artwork from other media.
  for (const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))) {
    const kind = namedProjectArtworkKind(entry.name)
    if (!kind || !entry.isFile()) continue
    if (requireMusicProject(id).projectFolderPath !== folder) break
    try {
      await importArtworksInternal(id,kind,[path.join(folder,entry.name)],folder)
    } catch {
      // A partially copied/unreadable image must not prevent another named image from importing.
      // The next focus/refresh retries without deleting or changing any source file.
    }
  }
  syncPrimaryThumbnailToLinkedCalendarVideo(id)
  return snapshot(id)
}
async function syncNamedArtworks(id: string): Promise<ProductionCenterSnapshot> {
  const pending = automaticImports.get(id)
  if (pending) return pending
  if (importing.has(id)) return snapshot(id)
  const task = scanNamedArtworks(id)
  automaticImports.set(id,task)
  try { return await task } finally { automaticImports.delete(id) }
}
export const productionCenterRepository = {
  snapshot,
  mutate,
  savePublicationDraft,
  importArtworks,
  syncNamedArtworks,
  syncPrimaryThumbnailToLinkedCalendarVideo,
  syncPublicationTextFromCalendarVideo,
}
