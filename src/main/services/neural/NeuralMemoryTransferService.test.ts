import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach,describe,expect,it,vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { createNeuralMemory,createStructuredCinematographyMemory,listNeuralLibrary,reviewNeuralMemory } from './NeuralMemoryLibrary'
import { exportNeuralMemories,exportNeuralMemoriesToObsidian,importNeuralMemories,importNeuralMemoriesFromObsidian } from './NeuralMemoryTransferService'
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

  it('exporta memórias cinematográficas estruturadas para Vault Obsidian em Markdown (YAML + wikilinks) e reimporta como candidatas', () => {
    createStructuredCinematographyMemory('a', {
      expectedAccountId: 'a',
      scope: 'user',
      targetId: null,
      title: 'Baterista diagonal traseira',
      category: 'Banda',
      confirmImmediately: true,
      knowledge: {
        schemaVersion: 1,
        techniqueSummary: 'Plano médio traseiro em diagonal atrás do baterista nas viradas.',
        observed: {
          framing: 'rear_diagonal',
          framingLabel: 'Plano médio traseiro em diagonal',
          cameraPosition: 'Atrás do baterista em diagonal',
          cameraHeight: 'high',
          cameraAngle: 'rear_three_quarter',
          composition: 'Pratos em primeiro plano, palco à frente',
          depthOfField: 'medium',
          subjectsAndActions: 'Baterista atacando virada de caixa e pratos',
          artistAudienceInteraction: 'Palco iluminado à frente',
          lightingAndAtmosphere: 'Contraluz recortando pratos',
          observedEnergy: 'high',
          emotionalTone: ['energetic'],
          instrumentsVisible: ['drums'],
        },
        inferred: {
          musicalTriggers: ['drum_fill', 'instrumental'],
          energyRange: ['medium', 'high'],
          suggestedCameraMotion: 'Aproximação suave',
          suggestedDurationSec: { min: 2, max: 4, musicAdaptive: true },
          applicationLayer: 'layerB_comfy_instrumental',
          recommendedEngine: 'comfy_audio2',
          musicalGenres: ['all'],
          continuityConstraints: ['Manter o baterista, kit, cenário e iluminação do projeto atual.'],
        },
      },
    })

    const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-obsidian-vault-'))
    try {
      const exported = exportNeuralMemoriesToObsidian('a', {
        expectedAccountId: 'a',
        scope: 'user',
        targetId: null,
        vaultFolderPath: vaultDir,
      })
      expect(exported.exportedCount).toBe(1)
      expect(exported.writtenFiles).toHaveLength(1)
      expect(fs.existsSync(exported.writtenFiles[0]!)).toBe(true)
      const md = exported.notes[0]!.markdown
      expect(md).toContain('atlas_neural_schema: 1')
      expect(md).toContain('framing: rear_diagonal')
      expect(md).toContain('[[Plano médio traseiro em diagonal]]')
      expect(md).toContain('## Observado na imagem')
      expect(md).toContain('## Inferência e aplicação musical')
      expect(md).toContain('## Restrições de continuidade (Neural Continuity)')

      const imported = importNeuralMemoriesFromObsidian('b', {
        expectedAccountId: 'b',
        scope: 'user',
        targetId: null,
        markdownNotes: exported.notes,
      })
      expect(imported).toMatchObject({ created: 1, duplicates: 0, conflicts: 0, failed: 0 })
      const bLib = listNeuralLibrary('b', b)
      expect(bLib.items[0]).toMatchObject({ title: 'Baterista diagonal traseira', status: 'candidate' })
    } finally {
      fs.rmSync(vaultDir, { recursive: true, force: true })
    }
  })
})
