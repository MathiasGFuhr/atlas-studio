import { beforeEach,describe,expect,it,vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { createNeuralMemory,listNeuralLibrary,reviewNeuralMemory } from './NeuralMemoryLibrary'
import { exportNeuralMemories,importNeuralMemories } from './NeuralMemoryTransferService'
let db:AppDatabase
vi.mock('../../db/database',()=>({getDb:()=>db,requestDatabasePersistSoon:()=>true}))
const a={expectedAccountId:'a',scope:'user' as const,targetId:null},b={...a,expectedAccountId:'b'}
const item={title:'Cortes',category:'Montagem',text:'Cortes no refrão'}
function makeConfirmed(){
  const m=createNeuralMemory('a',{...a,...item})
  reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:m.id,expectedRevision:m.revision,decision:'confirmed'})
}
describe('Transferência local de memória',()=>{
  beforeEach(async()=>{db=await createIsolatedTestDb();setNeuralEnabled('a',{expectedAccountId:'a',enabled:true});setNeuralEnabled('b',{expectedAccountId:'b',enabled:true})})
  it('exporta somente confirmadas sem IDs e importa como candidata no dono atual, com origem',()=>{
    makeConfirmed()
    createNeuralMemory('a',{...a,title:'Candidata',category:'Montagem',text:'Não exportar'})
    const out=exportNeuralMemories('a',a)
    expect(out.exported).toBe(1);expect(JSON.parse(out.json)).toEqual({format:'atlas-neural-memory',version:1,items:[item]})
    expect(importNeuralMemories('b',{...b,json:out.json})).toMatchObject({created:1,duplicates:0})
    expect(listNeuralLibrary('b',b).items[0]).toMatchObject({status:'candidate',origin:'imported_bundle'})
    expect(importNeuralMemories('b',{...b,json:out.json})).toMatchObject({created:0,duplicates:1})
  })
  it('rejeita pacote com owner, estado, versão ou itens inválidos antes de escrever',()=>{
    const envelope={format:'atlas-neural-memory',version:1,items:[item]}
    for(const invalid of [{...envelope,owner:'a'},{...envelope,version:2},{...envelope,items:[item,{...item,status:'confirmed'}]}]){
      expect(()=>importNeuralMemories('b',{...b,json:JSON.stringify(invalid)})).toThrow()
    }
    expect(listNeuralLibrary('b',b).total).toBe(0)
    expect(()=>importNeuralMemories('b',{...a,json:JSON.stringify(envelope)})).toThrow()
  })
  it('não sobrescreve conflitos nem exporta com conta desligada',()=>{
    makeConfirmed()
    createNeuralMemory('b',{...b,...item,text:'Outra regra'})
    const out=exportNeuralMemories('a',a)
    expect(importNeuralMemories('b',{...b,json:out.json})).toMatchObject({conflicts:1,created:0})
    expect(listNeuralLibrary('b',b).items[0]?.text).toBe('Outra regra')
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:false})
    expect(()=>exportNeuralMemories('a',a)).toThrow()
  })
})
