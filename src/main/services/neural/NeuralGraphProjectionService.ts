import type { NeuralGraphNode, NeuralGraphQuery, NeuralGraphSnapshot, NeuralScopeTarget } from '../../../shared/neural/contracts'
import { getDb } from '../../db/database'
import { isNeuralContextEnabled,requireNeuralEnabled } from './NeuralAccessPolicy'
import { listNeuralEditors,listNeuralScopeTargets,resolveNeuralTarget } from './NeuralOwnership'
import { projectNeuralContextUsage } from './NeuralRetrievalService'
import { neuralMemoryCard } from './NeuralMemoryLibrary'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'

const nodeId=(t:NeuralScopeTarget)=>'scope:'+t.scope+':'+(t.id??'self')
const MAX_SCOPES=12, MAX_MEMORIES=72

/** Somente vínculos existentes e itens da biblioteca canônica. Nenhuma relação semântica inventada;
 * escopos omitidos pelo limite são explicitados e podem ser consultados individualmente. */
export function projectNeuralGraph(authenticatedOwner:unknown,input:NeuralGraphQuery):NeuralGraphSnapshot {
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  const targets=listNeuralScopeTargets(owner)
  const focused=input.focus?resolveNeuralTarget(targets,input.focus.scope,input.focus.targetId):null
  const scopes=focused?[focused,...(focused.scope==='project'&&focused.channelId?targets.filter(t=>t.scope==='artist'&&t.id===focused.channelId):[])]:targets.slice(0,MAX_SCOPES)
  const nodes:NeuralGraphNode[]=[{id:'root',kind:'root',label:'Atlas Neural'}]
  const edges:NeuralGraphSnapshot['edges']=[]
  const ids=new Set(scopes.map(nodeId))
  const perScopeLimit=focused?40:12
  const db=getDb()
  const pages=scopes.map(target=>{
    const condition=target.scope==='user'?'channel_id IS NULL AND project_id IS NULL':target.scope==='artist'?'channel_id=? AND project_id IS NULL':'project_id=? AND (channel_id IS NULL OR channel_id IS ?)'
    const args=target.scope==='user'?[]:target.scope==='artist'?[target.id]:[target.id,target.channelId]
    const where="owner_user_id=? AND scope=? AND status IN ('candidate','confirmed') AND deleted_at IS NULL AND "+condition
    const total=Number(db.prepare('SELECT COUNT(*) AS total FROM ai_studio_memory_items WHERE '+where).get(owner,target.scope,...args)?.total??0)
    const items=db.prepare('SELECT id FROM ai_studio_memory_items WHERE '+where+' ORDER BY updated_at DESC,id LIMIT ?').all(owner,target.scope,...args,perScopeLimit)
      .flatMap(row=>{
        const item=aiStudioRepository.getMemoryItem(String(row.id),owner,true)
        return item?[neuralMemoryCard(item)]:[]
      })
    return {target,page:{total,items}}
  })
  for(const {target,page} of pages) {
    const id=nodeId(target),artistId='scope:artist:'+target.channelId
    nodes.push({id,kind:target.scope,label:target.label,count:page.total})
    edges.push({from:target.scope==='project'&&ids.has(artistId)?artistId:'root',to:id,kind:'ownership'})
  }
  let shownMemories=0
  // Round-robin para não esconder todas as memórias dos últimos escopos.
  for(let index=0;index<perScopeLimit&&shownMemories<MAX_MEMORIES;index++){
    for(const {target,page} of pages){
      if(shownMemories>=MAX_MEMORIES) break
      const memory=page.items[index]
      if(!memory) continue
      const id='memory:'+memory.id
      nodes.push({id,kind:memory.status,label:memory.title,detail:memory.category+' · '+(memory.text?memory.text.slice(0,400):'Conteúdo estruturado; consulte a biblioteca.')})
      edges.push({from:nodeId(target),to:id,kind:'scope'});shownMemories++
    }
  }
  const receipts:NeuralGraphSnapshot['receipts']=[]
  if(isNeuralContextEnabled(owner)){
    for(const editor of listNeuralEditors(owner)){
      if(focused?.scope==='project'&&editor.musicProjectId!==focused.id||focused?.scope==='artist'&&editor.channelId!==focused.id)continue
      try{
        const key='atlas_neural:v1:receipt:'+encodeURIComponent(owner)+':'+encodeURIComponent(editor.id)
        const receipt=JSON.parse(String(getDb().prepare('SELECT value FROM app_settings WHERE key=?').get(key)?.value??'null'))
        if(receipt?.editorProjectId!==editor.id||!Array.isArray(receipt.selected)||receipt.selected.length<1||receipt.selected.length>8||
          !Number.isSafeInteger(receipt.characters)||receipt.characters<=0||receipt.characters>2400||typeof receipt.preparedAt!=='string'||!Number.isFinite(Date.parse(receipt.preparedAt)))continue
        const usage=projectNeuralContextUsage(receipt.usage)
        receipts.push({projectName:editor.name,characters:receipt.characters,selections:receipt.selected.length,preparedAt:receipt.preparedAt,...(usage&&usage.promptCharacters>=receipt.characters?{usage}:{})})
      }catch { /* recibos inválidos não são projetados */ }
    }
  }
  return {nodes,edges,targets,shownMemories,totalScopedMemories:pages.reduce((n,p)=>n+p.page.total,0),hiddenScopes:focused?0:Math.max(0,targets.length-scopes.length),
    receipts:receipts.sort((a,b)=>b.preparedAt.localeCompare(a.preparedAt)).slice(0,5)}
}
