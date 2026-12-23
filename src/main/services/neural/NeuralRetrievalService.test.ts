import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled,setNeuralFeature,setNeuralContinuityEnabled,isNeuralContinuityEnabled } from './NeuralAccessPolicy'
import { createNeuralMemory,reviewNeuralMemory } from './NeuralMemoryLibrary'
import { retrieveChatNeuralContext,retrieveNeuralContext,prepareEditorNeuralContext,recordNeuralContextUsage } from './NeuralRetrievalService'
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
  it('não trata com fade e sem fade como duplicadas nem injeta regra ambígua',()=>{
    opt(true)
    add('Transição A','Refrão com fade.','project')
    add('Transição B','Refrão sem fade.','project')
    // Omissão conservadora, nunca dedupe para escolher uma regra ao acaso.
    expect(retrieveNeuralContext('a',input)).toBeNull()
    // A central normalmente impede o conflito. Simular registros legados
    // revisados que coexistem com a mesma categoria e título.
    db.prepare("UPDATE ai_studio_memory_items SET memory_key='Transição A' WHERE memory_key='Transição B'").run()
    expect(retrieveNeuralContext('a',input)).toBeNull()
  })
  it('conflito que não coincide com os termos do pedido não deixa a outra regra passar',()=>{
    opt(true)
    add('Transição A','Refrão com fade.','project')
    add('Transição B','Introdução em corte seco.','project')
    db.prepare("UPDATE ai_studio_memory_items SET memory_key='Transição A' WHERE memory_key='Transição B'").run()
    expect(retrieveNeuralContext('a',{...input,userText:'refrão fade'})).toBeNull()
  })
  it('regra específica que não coincide lexicalmente ainda impede fallback conflitante',()=>{
    opt(true)
    add('Transição','Refrão com fade.','user')
    add('Transição','Introdução em corte seco.','project')
    expect(retrieveNeuralContext('a',{...input,userText:'refrão fade'})).toBeNull()
    const result=retrieveNeuralContext('a',{...input,userText:'introdução seco'})!
    expect(result.receipt.selected[0]?.scope).toBe('project')
    expect(result.block).not.toContain('com fade')
  })
  it('benchmark sintético de seleção compacta exclui distratores e preserva limites sem chamadas IA',()=>{
    opt(true)
    const relevant=add('Iluminação','No refrão, preserve a iluminação âmbar.','project')
    const texts=['No refrão, preserve a iluminação âmbar.']
    for(let i=0;i<30;i++){
      const text=`Preferência de catálogo ${i}: arquivos PNG, capas, formatos e publicação.`
      texts.push(text);add('Arquivo '+i,text,i%2?'user':'artist')
    }
    const query={...input,userText:'refrão iluminação âmbar',staged:true}
    const answer=retrieveNeuralContext('a',query)!
    expect(answer.receipt.selected.map(x=>x.id)).toEqual([relevant.id])
    expect(answer.receipt.characters).toBeLessThanOrEqual(1150)
    expect(answer.block).not.toContain('Preferência de catálogo')
    expect(answer.block.length).toBeLessThan(texts.join('\n').length)
    expect(retrieveNeuralContext('a',query)?.receipt.hash).toBe(answer.receipt.hash)
    opt(false);expect(retrieveNeuralContext('a',query)).toBeNull()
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

describe('Neural Retrieval — contexto de chat independente do Editor',()=>{
  beforeEach(async()=>{
    db=await createIsolatedTestDb(); seed('a'); seed('b')
    for(const owner of ['a','b'])setNeuralEnabled(owner,{expectedAccountId:owner,enabled:true})
  })
  it('limita a memória revisada relevante aos vínculos provados e não usa fallback',()=>{
    const ok=add('Corte','Corte seco no refrão','artist')
    add('Corte pessoal','Corte pessoal sem flash','user')
    add('Corte projeto','Corte específico na batida','project')
    add('Corte candidata','MARCADOR_CANDIDATA','artist','a',false)
    add('Corte externa','MARCADOR_EXTERNA','artist','b')
    add('Catálogo','MARCADOR_DISTRAIDOR','user')
    aiStudioRepository.recordMemoryItem({ownerUserId:'a',scope:'user',category:'Corte',memoryKey:'Legado',memoryValue:{rule:'MARCADOR_LEGADO'},status:'confirmed'})
    expect(retrieveNeuralContext('a',input)).toBeNull() // opt-in do Editor continua desligado.
    const query={scope:'artist' as const,targetId:'channel-a',userText:'Corte'}
    const result=retrieveChatNeuralContext('a',query)!
    expect(result.selected.map(x=>x.id)).toContain(ok.id)
    expect(result.selected).toHaveLength(2)
    expect(result.block).not.toContain('Corte específico')
    expect(result.block).not.toContain('MARCADOR_')
    expect(retrieveChatNeuralContext('a',{...query,userText:'inexistentexyz'})).toBeNull()
    expect(()=>retrieveChatNeuralContext('a',{...query,targetId:'channel-b'})).toThrow('não autorizado')
    expect(db.prepare("SELECT value FROM app_settings WHERE key LIKE 'atlas_neural:v1:receipt:%'").get()).toBeFalsy()
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:false})
    expect(retrieveChatNeuralContext('a',query)).toBeNull()
  })
  it('preserva precedência, conflito, orçamento e literalidade no chat',()=>{
    add('Transição','Refrão com fade.','user')
    const specific=add('Transição','Introdução em corte seco.','project')
    const query={scope:'project' as const,targetId:'song-a',userText:'Refrão fade'}
    expect(retrieveChatNeuralContext('a',query)).toBeNull()
    expect(retrieveChatNeuralContext('a',{...query,userText:'Introdução seco'})?.selected.map(x=>x.id)).toEqual([specific.id])
    add('Ambígua A','Refrão com fade.','project')
    add('Ambígua B','Refrão sem fade.','project')
    expect(retrieveChatNeuralContext('a',query)).toBeNull()
    for(let i=0;i<20;i++)add('Luz '+i,'Iluminação codigo'+i+' '+('âmbar '.repeat(40)),'project')
    add('Luz longa','Iluminação '+('longa '.repeat(150))+' MARCADOR_FIM','project')
    const result=retrieveChatNeuralContext('a',{...query,userText:'Iluminação'})!
    expect(result.selected.length).toBeGreaterThan(0)
    expect(result.selected.length).toBeLessThanOrEqual(8)
    expect(result.block.length).toBeLessThanOrEqual(2400)
    expect(result.block).not.toContain('Luz longa')
    expect(result.block).not.toContain('MARCADOR_FIM')
    expect(retrieveChatNeuralContext('a',{...query,userText:'Iluminação'})?.block).toBe(result.block)
  })
})
