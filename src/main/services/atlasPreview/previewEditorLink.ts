import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'

const readJson=(file:string):Record<string,unknown>|null=>{
  try{return JSON.parse(fs.readFileSync(file,'utf8')) as Record<string,unknown>}catch{return null}
}
const children=(dir:string)=>{try{return fs.readdirSync(dir)}catch{return []}}

/**
 * Música de origem de uma montagem criada pelo Atlas Preview. Lê os estados gravados pela produção
 * (atual e histórico), então também vale para montagens entregues antes desta regra e renomeadas.
 */
export function previewMusicProjectIdForEditor(editorProjectId:string):string|null{
  const root=path.join(getUserDataPath(),'atlas-preview')
  for(const id of children(root)){
    const production=path.join(root,id,'video-production'),history=path.join(production,'history')
    const files=[path.join(production,'state.json'),...children(history).filter(f=>f.endsWith('.json')).map(f=>path.join(history,f))]
    if(!files.some(f=>readJson(f)?.editorProjectId===editorProjectId))continue
    const source=readJson(path.join(root,id,'plan.json'))?.sourceProjectId
    return typeof source==='string'&&source?source:null
  }
  return null
}
