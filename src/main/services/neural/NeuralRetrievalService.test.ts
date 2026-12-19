import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled,setNeuralFeature,setNeuralContinuityEnabled,isNeuralContinuityEnabled } from './NeuralAccessPolicy'
import { createNeuralMemory,reviewNeuralMemory } from './NeuralMemoryLibrary'
import { retrieveNeuralContext,prepareEditorNeuralContext,recordNeuralContextUsage } from './NeuralRetrievalService'
import { projectNeuralGraph } from './NeuralGraphProjectionService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import type { NeuralMemoryScope } from '../../../shared/neural/contracts'
let db: AppDatabase
vi.mock('../../db/database',()=>({ getDb:()=>db,requestDatabasePersistSoon:()=>true }))
vi.mock('./NeuralIdentity',()=>({resolveNeuralOwner:async()=> 'a'}))
const now='2026-12-19T12:00:00.000Z'
function seed(owner:string) {
  const c='channel-'+owner,p='song-'+owner,e='editor-'+owner
  db.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run(c,c,now,now)
  db.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(c+'-profile',owner,c,c,now,now)
  db.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(p,p,c,now,now)
  db.prepare('INSERT INTO editor_projects(id,name,music_project_id,channel_id,timeline_version,timeline_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(e,e,p,c,1,'{}',now,now)
  db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(p+'-run',owner,p,c,e,now,now)
}
const opt = (enabled:boolean) => setNeuralFeature('a',{expectedAccountId:'a',feature:'context',enabled})
const input={editorProjectId:'editor-a', userText:'Corte no refrão', scopes:['edit']}
function add(title:string,text:string,scope:NeuralMemoryScope='user',owner='a',confirm=true) {
  const item=createNeuralMemory(owner,{expectedAccountId:owner,scope,targetId:scope==='user'?null:scope==='artist'?'channel-'+owner:'song-'+owner,title,category:'Montagem',text})
  if (confirm) reviewNeuralMemory(owner,{expectedAccountId:owner,memoryId:item.id,expectedRevision:item.revision,decision:'confirmed'})
  return item
}
describe('Neural Retrieval — seleção estrita e contexto com orçamento',()=>{
  beforeEach(async()=>{
    db=await createIsolatedTestDb(); seed('a'); seed('b')
    for(const owner of ['a','b']) setNeuralEnabled(owner,{expectedAccountId:owner,enabled:true})
  })
  it('não consulta contexto com opt-in desligado ou conversa leve',()=>{
    add('Corte','Use batida no refrão.')
    expect(retrieveNeuralContext('a',input)).toBeNull()
    opt(true)
    expect(retrieveNeuralContext('a',{...input,scopes:['chat_light']})).toBeNull()
    expect(retrieveNeuralContext('a',{...input,userText:'Olá tudo bem'})).toBeNull()
    expect(retrieveNeuralContext('a',{...input,editorProjectId:'editor-b'})).toBeNull()
  })
  it('seleciona apenas confirmadas locais, exclui legado e outros escopos/donos',()=>{
    opt(true)
    const ok=add('Corte','Corte seco no refrão','artist')
    add('Corte candidata','não enviar candidata','user','a',false)
    add('Corte estrangeiro','não enviar estrangeira','artist','b')
    aiStudioRepository.recordMemoryItem({ownerUserId:'a',scope:'user',category:'Corte',memoryKey:'Legado',memoryValue:{rule:'não enviar legado'},status:'confirmed'})
    const result=retrieveNeuralContext('a',input)!
    expect(result.receipt.selected.map(x=>x.id)).toEqual([ok.id])
    expect(result.block).toContain('Corte seco')
    expect(result.block).not.toContain('não enviar')
  })
  it('prioriza o projeto em conflitos de título e não inclui regra longa ou conteúdo duplicado',()=>{
    opt(true)
    add('Corte','Cortar na primeira batida.','user')
    const project=add('Corte','Corte na segunda batida.','project')
    add('Corte longo','refrão '.repeat(100),'artist')
    add('Corte duplicado','Corte na segunda batida.','project')
    const result=retrieveNeuralContext('a',{...input,staged:true})!
    expect(result.receipt.selected.length).toBe(1)
    expect(result.block).toContain('segunda')
    expect(result.block).not.toContain('primeira')
    expect(result.receipt.characters).toBeLessThanOrEqual(1150)
    expect(result.receipt.selected[0]?.scope).toBe('project')
    expect(project.id).toBeTruthy()
  })
  it('derruba acesso se propriedade divergir e preserva preferências independentes',()=>{
    opt(true)
    setNeuralContinuityEnabled('a',{expectedAccountId:'a',enabled:true})
    expect(retrieveNeuralContext('a',input)).toBeNull()
    add('Corte','Corte no refrão.')
    expect(retrieveNeuralContext('a',input)).not.toBeNull()
    opt(false); expect(isNeuralContinuityEnabled('a')).toBe(true)
    opt(true); expect(isNeuralContinuityEnabled('a')).toBe(true)
    db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('conflict','b','song-a','channel-a','editor-a',now,now)
    expect(retrieveNeuralContext('a',input)).toBeNull()
  })
  it('associa telemetria informada à preparação exata, sem texto, estimativa ou vazamento',async()=>{
    opt(true);add('Corte','Corte no refrão.')
    const signal=new AbortController().signal
    const a=(await prepareEditorNeuralContext(input,'a',signal))!
    const usage={inputTokens:100,outputTokens:12,cachedInputTokens:30,cacheWriteTokens:null,reasoningTokens:null,totalTokens:112}
    const prompt='pedido sigiloso '+a.block
    await recordNeuralContextUsage('a',a,'codex',prompt,usage)
    const projection=projectNeuralGraph('a',{expectedAccountId:'a'})
    expect(projection.receipts[0]?.usage).toEqual({provider:'codex',promptCharacters:prompt.length,reportedInputTokens:100,reportedTotalTokens:112,reportedCachedInputTokens:30})
    const stored=db.prepare("SELECT value FROM app_settings WHERE key LIKE 'atlas_neural:v1:receipt:%'").get()
    expect(String(stored?.value)).not.toContain('pedido sigiloso')
    expect(String(stored?.value)).not.toContain('refrão')
    const b=(await prepareEditorNeuralContext(input,'a',signal))!
    await recordNeuralContextUsage('a',a,'codex',prompt,usage)
    expect(projectNeuralGraph('a',{expectedAccountId:'a'}).receipts[0]?.usage).toBeUndefined()
    await recordNeuralContextUsage('a',b,'claude',b.block,null)
    expect(projectNeuralGraph('a',{expectedAccountId:'a'}).receipts[0]?.usage?.reportedTotalTokens).toBeNull()
    const c=(await prepareEditorNeuralContext(input,'a',signal))!
    opt(false);opt(true)
    await recordNeuralContextUsage('a',c,'codex',c.block,usage)
    expect(projectNeuralGraph('a',{expectedAccountId:'a'}).receipts[0]?.usage).toBeUndefined()
  })
  it('adapter não prepara para dono de execução divergente nem cancelamento, recibo sem texto',async()=>{
    opt(true); add('Corte','Corte no refrão.')
    const controller=new AbortController()
    expect(await prepareEditorNeuralContext(input,'b',controller.signal)).toBeNull()
    const result=await prepareEditorNeuralContext(input,'a',controller.signal)
    expect(result?.receipt.selected.length).toBe(1)
    const row=db.prepare("SELECT value FROM app_settings WHERE key LIKE 'atlas_neural:v1:receipt:%'").get()
    expect(String(row?.value)).not.toContain('refrão')
    controller.abort()
    expect(await prepareEditorNeuralContext(input,'a',controller.signal)).toBeNull()
  })
})
