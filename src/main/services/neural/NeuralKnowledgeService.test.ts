import { beforeEach,describe,expect,it,vi } from 'vitest'
import type {AppDatabase} from '../../db/database'
import {createIsolatedTestDb} from '../aiStudio/aiStudioTestDb'
import {setNeuralEnabled} from './NeuralAccessPolicy'
import {readNeuralKnowledge} from './NeuralKnowledgeService'
let db:AppDatabase
vi.mock('../../db/database',()=>({getDb:()=>db,requestDatabasePersistSoon:()=>true}))
describe('Biblioteca técnica Neural offline',()=>{
  beforeEach(async()=>{db=await createIsolatedTestDb();setNeuralEnabled('a',{expectedAccountId:'a',enabled:true})})
  it('reusa lentes do Atlas, fontes apenas indicadas e gate de custos sem fazer fetch',()=>{
    const fetchSpy=vi.spyOn(globalThis,'fetch')
    try{
      const data=readNeuralKnowledge('a',{expectedAccountId:'a',format:'cinematic'})
      expect(data.direction.length).toBeGreaterThan(0);expect(data.review.length).toBeGreaterThan(0)
      expect(data.sources.length).toBeGreaterThan(0)
      expect(data.sources.every(s=>s.accessMode==='source_found'&&s.url.startsWith('https://'))).toBe(true)
      expect(data.onlineResearch).toMatchObject({available:false,classification:'unknown'})
      expect(fetchSpy).not.toHaveBeenCalled()
    }finally{fetchSpy.mockRestore()}
  })
  it('nega acesso com conta trocada ou recurso desligado',()=>{
    expect(()=>readNeuralKnowledge('b',{expectedAccountId:'a',format:'live'})).toThrow()
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:false})
    expect(()=>readNeuralKnowledge('a',{expectedAccountId:'a',format:'live'})).toThrow()
  })
})
