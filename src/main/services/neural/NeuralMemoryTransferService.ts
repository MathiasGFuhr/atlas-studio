import { z } from 'zod'
import type { NeuralTransferQuery,NeuralTransferExport,NeuralTransferImport,NeuralTransferResult } from '../../../shared/neural/contracts'
import { getDb } from '../../db/database'
import { requireNeuralEnabled } from './NeuralAccessPolicy'
import { listNeuralScopeTargets,resolveNeuralTarget } from './NeuralOwnership'
import { createNeuralMemory,listNeuralLibrary } from './NeuralMemoryLibrary'

const LIMIT=20, MAX_JSON=60000
const item=z.object({title:z.string().trim().min(1).max(180),category:z.string().trim().min(1).max(80),text:z.string().trim().min(1).max(4000)}).strict()
const bundle=z.object({format:z.literal('atlas-neural-memory'),version:z.literal(1),items:z.array(item).max(LIMIT)}).strict()

/** Exportação humana, apenas memórias confirmadas cujo conteúdo é integralmente exibível.
 * Nenhum owner, ID de projeto, estado, origem de ferramenta, segredo auxiliar ou payload arbitrário. */
export function exportNeuralMemories(authenticatedOwner:unknown,input:NeuralTransferQuery):NeuralTransferExport{
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  const page=listNeuralLibrary(owner,{...input,status:'confirmed'})
  const entries:Array<z.infer<typeof item>>=[]
  let consumed=0,omitted=0
  for(const memory of page.items.slice(0,LIMIT)){
    if(memory.origin==='web_research'||!memory.reviewable||!memory.text.trim()){consumed++;omitted++;continue}
    const candidate={title:memory.title,category:memory.category,text:memory.text}
    if(JSON.stringify({format:'atlas-neural-memory',version:1,items:[...entries,candidate]},null,2).length>MAX_JSON)break
    entries.push(candidate);consumed++
  }
  const offset=(input.offset??0)+consumed
  return {json:JSON.stringify({format:'atlas-neural-memory',version:1,items:entries},null,2),exported:entries.length,omitted,nextOffset:offset<page.total?offset:null}
}

/** Valida todo o envelope antes da primeira gravação. Toda importação vira candidata
 * no escopo selecionado agora, nunca herda dono/confirmada do pacote. */
export function importNeuralMemories(authenticatedOwner:unknown,input:NeuralTransferImport):NeuralTransferResult{
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  const target=resolveNeuralTarget(listNeuralScopeTargets(owner),input.scope,input.targetId)
  if(typeof input.json!=='string'||input.json.length>MAX_JSON)throw new Error('Pacote muito grande; limite de 60.000 caracteres.')
  const parsed=bundle.parse(JSON.parse(input.json))
  const existing=new Set(getDb().prepare('SELECT id FROM ai_studio_memory_items WHERE owner_user_id=? AND scope=?').all(owner,target.scope).map(row=>String(row.id)))
  const result:NeuralTransferResult={created:0,duplicates:0,conflicts:0,failed:0}
  for(const entry of parsed.items){
    try{
      const created=createNeuralMemory(owner,{expectedAccountId:owner,scope:target.scope,targetId:target.id,...entry},'imported_bundle')
      if(existing.has(created.id)) result.duplicates++
      else{existing.add(created.id);result.created++}
    }catch(error){
      if(error instanceof Error&&error.message.includes('Já existe memória'))result.conflicts++
      else result.failed++
    }
  }
  return result
}
