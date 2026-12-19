import { beforeEach,describe,expect,it,vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { createNeuralMemory,reviewNeuralMemory } from './NeuralMemoryLibrary'
import { projectNeuralGraph } from './NeuralGraphProjectionService'
import type { NeuralMemoryScope } from '../../../shared/neural/contracts'
let db:AppDatabase
vi.mock('../../db/database',()=>({getDb:()=>db,requestDatabasePersistSoon:()=>true}))
const now='2026-12-19T12:00:00.000Z'
function seed(owner:string){
  const c='channel-'+owner,p='song-'+owner
  db.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run(c,c,now,now)
  db.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(c+'-profile',owner,c,c,now,now)
  db.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(p,p,c,now,now)
  db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(p+'-run',owner,p,c,now,now)
  setNeuralEnabled(owner,{expectedAccountId:owner,enabled:true})
}
function add(owner:string,scope:NeuralMemoryScope,title:string){
  return createNeuralMemory(owner,{expectedAccountId:owner,scope,targetId:scope==='user'?null:scope==='artist'?'channel-'+owner:'song-'+owner,title,category:'Montagem',text:'Regra de '+title})
}
describe('Grafo Neural — projeção de dados reais',()=>{
  beforeEach(async()=>{db=await createIsolatedTestDb();seed('a');seed('b')})
  it('liga apenas escopo comprovado, cantor/projeto e memórias reais com estados diferentes',()=>{
    const candidate=add('a','project','cortes'),confirmed=add('a','artist','ritmo')
    reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:confirmed.id,expectedRevision:confirmed.revision,decision:'confirmed'})
    add('b','user','privado')
    const graph=projectNeuralGraph('a',{expectedAccountId:'a'})
    expect(graph.shownMemories).toBe(2)
    expect(graph.nodes.find(n=>n.id==='memory:'+candidate.id)?.kind).toBe('candidate')
    expect(graph.nodes.find(n=>n.id==='memory:'+confirmed.id)?.kind).toBe('confirmed')
    expect(graph.edges).toContainEqual({from:'scope:artist:channel-a',to:'scope:project:song-a',kind:'ownership'})
    expect(graph.edges).toContainEqual({from:'scope:project:song-a',to:'memory:'+candidate.id,kind:'scope'})
    expect(JSON.stringify(graph)).not.toContain('privado')
  })
  it('foco rejeita alvos estrangeiros, OFF e sessão trocada',()=>{
    expect(()=>projectNeuralGraph('a',{expectedAccountId:'a',focus:{scope:'project',targetId:'song-b'}})).toThrow()
    expect(()=>projectNeuralGraph('b',{expectedAccountId:'a'})).toThrow()
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:false})
    expect(()=>projectNeuralGraph('a',{expectedAccountId:'a'})).toThrow()
  })
  it('limita nós sem inventar totais; permite aprofundar um escopo e exclui apagados',()=>{
    for(let i=0;i<16;i++)add('a','user','Memória '+i)
    const item=add('a','user','Remover')
    reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:item.id,expectedRevision:item.revision,decision:'deleted'})
    const overview=projectNeuralGraph('a',{expectedAccountId:'a'})
    expect(overview.shownMemories).toBe(12)
    expect(overview.totalScopedMemories).toBe(16)
    const focus=projectNeuralGraph('a',{expectedAccountId:'a',focus:{scope:'user',targetId:null}})
    expect(focus.shownMemories).toBe(16)
    expect(focus.nodes.some(n=>n.id==='memory:'+item.id)).toBe(false)
    expect(focus.edges.every(e=>focus.nodes.some(n=>n.id===e.from)&&focus.nodes.some(n=>n.id===e.to))).toBe(true)
  })
})
