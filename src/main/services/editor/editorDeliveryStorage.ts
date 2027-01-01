import fs from 'node:fs'
import path from 'node:path'
import { randomInt } from 'node:crypto'
import { projectRepository } from '../../repositories/projectRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import type { EditorProject } from '../../../shared/editor/types'
import { makeWatermark, upsertWatermark } from '../../../shared/editor/timelineOps'
import { importEditorMedia } from './editorMedia'
import { readEditorSetting as setting, saveEditorSetting as save } from './editorAppSettings'
import { artistLogosFor, buildVideoWatermark, hasVideoOnTimeline, legacyWatermark, renewLegacyWatermark, saveAutomaticWatermark, WATERMARK_FOLDER_PREFIX as FOLDER_PREFIX } from './videoWatermark'
import { logger } from '../logging/logger'
import { previewMusicProjectIdForEditor } from '../atlasPreview/previewEditorLink'
import { createProjectFolder, folderExists } from '../storage/projectFolders'
import { EDITOR_EXPORT_FOLDER_NAME, ensureEditorExportDirectory } from '../storage/editorExportStorage'
export { reserveDeliveryPath } from '../storage/editorExportStorage'

const USED_PREFIX='editor_watermark_applied:v1:'
const EXPORT_PREFIX='editor_delivery_folder:v1:'
const rootKey=(channelId:string)=>FOLDER_PREFIX+channelId
export function editorDeliveryChannel(project:EditorProject):string|null {
  const music=project.musicProjectId?projectRepository.get(project.musicProjectId):null
  if(music?.channelId&&project.channelId&&music.channelId!==project.channelId) throw new Error('O cantor da montagem é diferente do cantor do projeto musical. Corrija o vínculo.')
  return music?.channelId??project.channelId??null
}
export function watermarkFiles(folder:string|null):string[]{
  if(!folder||!path.isAbsolute(folder))return []
  try {
    return fs.readdirSync(folder,{withFileTypes:true}).filter(e=>e.isFile()&&/\.(png|webp|jpe?g)$/i.test(e.name)).map(e=>path.join(folder,e.name)).filter(f=>{try{const s=fs.statSync(f);return s.size>0&&s.size<=50*1024*1024}catch{return false}}).sort()
  }catch{return []}
}
export function watermarkFolderForChannel(channelId:string|null):{folderPath:string|null;count:number} {
  const folderPath=channelId?setting(rootKey(channelId)):null
  return {folderPath,count:watermarkFiles(folderPath).length}
}
export function setWatermarkFolderForChannel(channelId:string,folder:string){
  if(!channelRepository.get(channelId))throw new Error('Cantor não encontrado.')
  if(!path.isAbsolute(folder)||!folderExists(folder))throw new Error('Pasta de marcas d’água indisponível.')
  const resolved=path.resolve(folder)
  if(!watermarkFiles(resolved).length)throw new Error('A pasta não possui imagens PNG, JPG ou WebP válidas.')
  save(rootKey(channelId),resolved)
  return watermarkFolderForChannel(channelId)
}
export function randomWatermarkForChannel(channelId:string|null,exclude?:string|null):string|null{
  const files=watermarkFiles(watermarkFolderForChannel(channelId).folderPath)
  if(!files.length)return null
  const distinct=exclude?files.filter(f=>path.resolve(f).toLowerCase()!==path.resolve(exclude).toLowerCase()):files
  const choices=distinct.length?distinct:files
  return choices[randomInt(choices.length)]!
}
export function recordEditorWatermarkChoice(projectId:string){save(USED_PREFIX+projectId,'1')}
const inFlight=new Map<string,Promise<EditorProject>>()
/** Uma tentativa por sessão: se o desenho falhar, a marca antiga fica e o próximo uso do app tenta de novo. */
const renewed=new Set<string>()
const needsRenewal=(project:EditorProject)=>!renewed.has(project.id)&&Boolean(legacyWatermark(project))
/** A marca ainda vai ser desenhada para este vídeo (alguns segundos): quem abre o projeto não precisa esperar. */
export function needsDesignedWatermark(project:EditorProject):boolean{
  if(needsRenewal(project))return true
  return project.timeline.watermarks.length===0&&hasVideoOnTimeline(project.timeline)&&!setting(USED_PREFIX+project.id)
}
/** Todo vídeo recebe sozinho o logotipo do artista com o nome da música. Uma marca removida à mão não volta. */
export async function ensureEditorWatermark(project:EditorProject):Promise<EditorProject> {
  const pending=inFlight.get(project.id)
  if(pending)return pending
  const channelId=editorDeliveryChannel(project)
  if(needsRenewal(project)){
    renewed.add(project.id)
    const renewal=renewLegacyWatermark(project).catch(error=>{
      logger.warn('editor.watermark.renew_failed',{projectId:project.id,error:String(error)})
      return project
    })
    inFlight.set(project.id,renewal)
    try{return await renewal}finally{inFlight.delete(project.id)}
  }
  if(setting(USED_PREFIX+project.id))return project
  if(project.timeline.watermarks.length){recordEditorWatermarkChoice(project.id);return project}
  if(!hasVideoOnTimeline(project.timeline))return project
  const operation=(async()=>{
    // Pasta cadastrada só com imagens que não viram silhueta (brasões coloridos): entra a imagem como ela é.
    const chosen=(await artistLogosFor(project)).length?null:randomWatermarkForChannel(channelId)
    if(!chosen){
      const {watermark}=await buildVideoWatermark(project)
      if(setting(USED_PREFIX+project.id))return editorRepository.getProject(project.id)??project
      const saved=saveAutomaticWatermark(project.id,watermark)
      if(!saved)throw new Error('Projeto não encontrado.')
      recordEditorWatermarkChoice(project.id)
      return saved
    }
    const imported=await importEditorMedia({projectId:project.id,paths:[chosen],origin:'file'})
    const image=imported.assets.find(a=>a.kind==='image')
    const latest=editorRepository.getProject(project.id)
    if(!latest)throw new Error('Projeto não encontrado.')
    if(latest.timeline.watermarks.length||setting(USED_PREFIX+project.id))return latest
    if(!image)throw new Error('Não foi possível importar a marca da pasta cadastrada.')
    const updated=editorRepository.updateProject(project.id,{timeline:upsertWatermark(latest.timeline,makeWatermark(image.id)),expectedVersion:latest.timelineVersion})
    if(!updated)throw new Error('Projeto não encontrado.')
    recordEditorWatermarkChoice(project.id)
    return updated
  })()
  inFlight.set(project.id,operation)
  try{return await operation}finally{inFlight.delete(project.id)}
}

/** Montagem do Atlas Preview sem vínculo próprio: a música de onde ela saiu, se for do mesmo cantor. */
export function previewSourceMusic(project:EditorProject){
  if(project.musicProjectId)return null
  const id=previewMusicProjectIdForEditor(project.id)
  const music=id?projectRepository.get(id):null
  return music&&(!project.channelId||!music.channelId||music.channelId===project.channelId)?music:null
}

/** Pasta explícita da música sempre vence; montagem do Atlas Preview usa a da música de origem. Projeto avulso recebe uma pasta própria e persistente. */
export function resolveEditorDeliveryFolder(project:EditorProject):string{
  const music=project.musicProjectId?projectRepository.get(project.musicProjectId):previewSourceMusic(project)
  if(project.musicProjectId&&!music)throw new Error('Projeto musical vinculado não encontrado.')
  if(music?.projectFolderPath){
    const target=path.resolve(music.projectFolderPath)
    fs.mkdirSync(target,{recursive:true})
    // A publicação localiza a música por esta chave quando a montagem não tem vínculo próprio.
    if(!project.musicProjectId)save(EXPORT_PREFIX+project.id,target)
    return target
  }
  if(!music){
    const saved=setting(EXPORT_PREFIX+project.id)
    if(saved&&folderExists(saved))return path.resolve(saved)
    // Montagens legadas podem ter sido criadas antes do vínculo música/editor.
    // Only reuse a unique exact name within the actual artist; never infer from another artist.
    if(project.channelId){
      const matches=projectRepository.list({projectType:'music'}).filter(m=>
        m.channelId===project.channelId&&m.name.trim().toLocaleLowerCase()===project.name.trim().toLocaleLowerCase()&&m.projectFolderPath&&path.isAbsolute(m.projectFolderPath))
      if(matches.length===1){
        const target=path.resolve(matches[0]!.projectFolderPath!)
        fs.mkdirSync(target,{recursive:true})
        save(EXPORT_PREFIX+project.id,target)
        return target
      }
    }
    const last=project.lastExportPath?path.dirname(path.resolve(project.lastExportPath)):null
    if(last&&folderExists(last)){
      // Um legado que já exportou na subpasta não pode ganhar Exportação/Exportação.
      const leaf=path.basename(last).normalize('NFC').toLowerCase()
      const root=leaf===EDITOR_EXPORT_FOLDER_NAME.toLowerCase()||leaf==='09_exportacao'?path.dirname(last):last
      save(EXPORT_PREFIX+project.id,root)
      return root
    }
  }
  const artist=editorDeliveryChannel(project)
  const parentFolder=artist?channelRepository.get(artist)?.folderPath??null:null
  const folder=createProjectFolder({name:music?.name??project.name,projectType:'music',parentFolder})
  if(music)projectRepository.update(music.id,{projectFolderPath:folder})
  if(!project.musicProjectId)save(EXPORT_PREFIX+project.id,folder)
  return path.resolve(folder)
}
/** Entrega final/cenas na mesma subpasta de cada montagem; Shorts continuam na raiz do projeto. */
export function resolveEditorExportFolder(project: EditorProject): string {
  editorDeliveryChannel(project)
  return ensureEditorExportDirectory(resolveEditorDeliveryFolder(project))
}
