import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import { tryReadJsonDurable } from './durableJson'

const readJson=(file:string):Record<string,unknown>|null=>tryReadJsonDurable<Record<string,unknown>>(file)
const children=(dir:string)=>{try{return fs.readdirSync(dir)}catch{return []}}
const previewRoot=()=>path.join(getUserDataPath(),'atlas-preview')
const showsRoot=()=>path.join(getUserDataPath(),'atlas-shows')
/** Montagens entregues por uma produção: a atual e as do histórico. */
function deliveredEditorIds(previewId:string):string[]{
  const production=path.join(previewRoot(),previewId,'video-production'),history=path.join(production,'history')
  const files=[path.join(production,'state.json'),...children(history).filter(f=>f.endsWith('.json')).map(f=>path.join(history,f))]
  return files.map(f=>readJson(f)?.editorProjectId).filter((id):id is string=>typeof id==='string'&&Boolean(id))
}
const sourceMusicId=(previewId:string)=>readJson(path.join(previewRoot(),previewId,'plan.json'))?.sourceProjectId

export interface PreviewReferenceSummaryForEditor {
  id: string
  name: string
  role: 'singer' | 'band' | 'stage' | 'object' | 'camera'
  path: string
}

export interface PreviewOriginForEditor {
  kind: 'atlas_preview' | 'atlas_show'
  previewId: string
  showId: string | null
  name: string | null
  sourceProjectId: string | null
  sourceChannelId: string | null
  flowProjectId: string | null
  flowBatchId: string | null
  references: PreviewReferenceSummaryForEditor[]
  supersededReferenceIds: string[]
}

function readPreviewOriginPlan(previewId:string,showId:string|null):PreviewOriginForEditor|null{
  const plan=readJson(path.join(previewRoot(),previewId,'plan.json'))
  if(!plan)return null
  const rawRefs=Array.isArray(plan.references)?plan.references:[]
  const references:PreviewReferenceSummaryForEditor[]=[]
  for(const item of rawRefs){
    if(!item||typeof item!=='object')continue
    const r=item as Record<string,unknown>
    const id=typeof r.id==='string'?r.id.trim():''
    const name=typeof r.name==='string'?r.name.trim():''
    const filePath=typeof r.path==='string'?r.path.trim():''
    const role=r.role==='singer'||r.role==='band'||r.role==='stage'||r.role==='object'||r.role==='camera'?r.role:null
    if(id&&filePath&&role)references.push({id,name:name||id,role,path:filePath})
  }
  const superseded=new Set<string>()
  const automation=plan.automation&&typeof plan.automation==='object'?plan.automation as Record<string,unknown>:null
  const autoRefs=Array.isArray(automation?.references)?automation.references:[]
  for(const item of autoRefs){
    if(!item||typeof item!=='object')continue
    const job=item as Record<string,unknown>
    if(Array.isArray(job.historyReferenceIds)){
      for(const oldId of job.historyReferenceIds)if(typeof oldId==='string'&&oldId)superseded.add(oldId)
    }
    if(typeof job.referenceId==='string'&&job.referenceId&&Array.isArray(job.sourceIds)){
      for(const srcId of job.sourceIds)if(typeof srcId==='string'&&srcId&&srcId!==job.referenceId)superseded.add(srcId)
    }
  }
  return {
    kind:showId?'atlas_show':'atlas_preview',
    previewId,
    showId,
    name:typeof plan.name==='string'&&plan.name.trim()?plan.name.trim():null,
    sourceProjectId:typeof plan.sourceProjectId==='string'&&plan.sourceProjectId.trim()?plan.sourceProjectId.trim():null,
    sourceChannelId:typeof plan.sourceChannelId==='string'&&plan.sourceChannelId.trim()?plan.sourceChannelId.trim():null,
    flowProjectId:typeof plan.flowProjectId==='string'&&plan.flowProjectId.trim()?plan.flowProjectId.trim():null,
    flowBatchId:typeof plan.flowBatchId==='string'&&plan.flowBatchId.trim()?plan.flowBatchId.trim():null,
    references,
    supersededReferenceIds:[...superseded],
  }
}

/**
 * Resolve o contexto de origem de uma montagem entregue pelo Atlas Preview (clipe ou show),
 * permitindo ao Editor recuperar o projeto Flow, vínculo remoto e referências originais.
 */
export function previewOriginForEditor(editorProjectId:string):PreviewOriginForEditor|null{
  for(const id of children(previewRoot())){
    if(!deliveredEditorIds(id).includes(editorProjectId))continue
    return readPreviewOriginPlan(id,null)
  }
  for(const showId of children(showsRoot())){
    const show=readJson(path.join(showsRoot(),showId,'show.json'))
    if(!show||show.editorProjectId!==editorProjectId)continue
    const songs=Array.isArray(show.songs)?show.songs.filter((s):s is string=>typeof s==='string'&&Boolean(s)):[]
    for(const songId of songs){
      const origin=readPreviewOriginPlan(songId,showId)
      if(origin)return origin
    }
  }
  return null
}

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
/** Montagens entregues por um Atlas Preview específico (atual e histórico). */
export function previewDeliveredEditorIds(previewId:string):string[]{
  return previewId?[...new Set(deliveredEditorIds(previewId))]:[]
}
/** Projetos Flow locais criados pelo Atlas Preview para uma música específica. */
export function previewFlowProjectIdsForMusic(musicProjectId:string):string[]{
  if(!musicProjectId)return []
  return [...new Set(children(previewRoot())
    .map(id=>readJson(path.join(previewRoot(),id,'plan.json')))
    .filter(plan=>plan?.sourceProjectId===musicProjectId)
    .map(plan=>typeof plan?.flowProjectId==='string'?plan.flowProjectId.trim():'')
    .filter(Boolean))]
}
