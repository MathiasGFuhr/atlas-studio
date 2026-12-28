import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'

const readJson=(file:string):Record<string,unknown>|null=>{
  try{return JSON.parse(fs.readFileSync(file,'utf8')) as Record<string,unknown>}catch{return null}
}
const children=(dir:string)=>{try{return fs.readdirSync(dir)}catch{return []}}
const previewRoot=()=>path.join(getUserDataPath(),'atlas-preview')
/** Montagens entregues por uma produção: a atual e as do histórico. */
function deliveredEditorIds(previewId:string):string[]{
  const production=path.join(previewRoot(),previewId,'video-production'),history=path.join(production,'history')
  const files=[path.join(production,'state.json'),...children(history).filter(f=>f.endsWith('.json')).map(f=>path.join(history,f))]
  return files.map(f=>readJson(f)?.editorProjectId).filter((id):id is string=>typeof id==='string'&&Boolean(id))
}
const sourceMusicId=(previewId:string)=>readJson(path.join(previewRoot(),previewId,'plan.json'))?.sourceProjectId

/**
 * Música de origem de uma montagem criada pelo Atlas Preview. Lê os estados gravados pela produção
 * (atual e histórico), então também vale para montagens entregues antes desta regra e renomeadas.
 */
export function previewMusicProjectIdForEditor(editorProjectId:string):string|null{
  for(const id of children(previewRoot())){
    if(!deliveredEditorIds(id).includes(editorProjectId))continue
    const source=sourceMusicId(id)
    return typeof source==='string'&&source?source:null
  }
  return null
}
/** Caminho inverso: as montagens que o Atlas Preview entregou para uma música. */
export function previewEditorIdsForMusic(musicProjectId:string):string[]{
  return [...new Set(children(previewRoot()).filter(id=>sourceMusicId(id)===musicProjectId).flatMap(deliveredEditorIds))]
}
