import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import type { NeuralLibraryQuery, NeuralCreateMemoryInput } from '../../../shared/neural/contracts'
let db: AppDatabase
vi.mock('../../db/database', () => ({ getDb: () => db, requestDatabasePersistSoon: () => true }))
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { createNeuralMemory, listNeuralLibrary, reviewNeuralMemory } from './NeuralMemoryLibrary'
const now = '2026-12-19T12:00:00.000Z'
const query: NeuralLibraryQuery = { expectedAccountId: 'a', scope: 'user', targetId: null }
const input: NeuralCreateMemoryInput = { ...query, title: 'Cortes limpos', category: 'Edição', text: 'Cortar na batida.' }

function seed(owner: string, channel: string, project: string) {
  db.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run(channel, channel, now, now)
  db.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(channel+'-profile', owner, channel, channel, now, now)
  db.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(project, project, channel, now, now)
  db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(project+'-run', owner, project, channel, now, now)
}
describe('NeuralMemoryLibrary — biblioteca canônica e revisão humana', () => {
  beforeEach(async () => {
    db = await createIsolatedTestDb()
    seed('a','mara','song-a'); seed('b','other','song-b')
    setNeuralEnabled('a', { expectedAccountId: 'a', enabled: true })
  })
  it('lista só alvos de propriedade comprovada e bloqueia escopo estrangeiro', () => {
    expect(listNeuralLibrary('a', query).targets.map(t => [t.scope,t.id])).toEqual([['user',null],['artist','mara'],['project','song-a']])
    expect(() => listNeuralLibrary('a',{...query,scope:'artist',targetId:'other'})).toThrow()
    expect(() => createNeuralMemory('a',{...input,scope:'project',targetId:'song-b'})).toThrow()
    expect(() => listNeuralLibrary('b',query)).toThrow()
  })
  it('cria candidata, busca, deduplica e exige revisão explícita', () => {
    const item = createNeuralMemory('a',input)
    expect(item.status).toBe('candidate')
    expect(createNeuralMemory('a',{...input,title:' CORTES LIMPOS '}).id).toBe(item.id)
    expect(() => createNeuralMemory('a',{...input,text:'Outra regra'})).toThrow(/Já existe/)
    expect(listNeuralLibrary('a',{...query,search:'batida'}).items.map(m=>m.id)).toEqual([item.id])
    expect(listNeuralLibrary('a',{...query,status:'confirmed'}).total).toBe(0)
    reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:item.id,expectedRevision:item.revision,decision:'confirmed'})
    expect(listNeuralLibrary('a',{...query,status:'confirmed'}).total).toBe(1)
  })
  it('mantém os escopos estritos, rejeita vínculos divergentes mesmo em registros do dono',() => {
    const artist = createNeuralMemory('a',{...input,scope:'artist',targetId:'mara'})
    const project = createNeuralMemory('a',{...input,scope:'project',targetId:'song-a'})
    aiStudioRepository.recordMemoryItem({ownerUserId:'a',scope:'project',projectId:'song-a',channelId:'other',category:'Edição',memoryKey:'fora',memoryValue:{rule:'não mostrar'}})
    expect(listNeuralLibrary('a',query).total).toBe(0)
    expect(listNeuralLibrary('a',{...query,scope:'artist',targetId:'mara'}).items.map(m=>m.id)).toEqual([artist.id])
    expect(listNeuralLibrary('a',{...query,scope:'project',targetId:'song-a'}).items.map(m=>m.id)).toEqual([project.id])
  })
  it('revalida propriedade e versão antes de editar, rejeitar e excluir', () => {
    const item=createNeuralMemory('a',input)
    reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:item.id,expectedRevision:item.revision,decision:'confirmed',text:'Cortes no refrão.'})
    const latest=listNeuralLibrary('a',query).items[0]!
    expect(latest.text).toBe('Cortes no refrão.')
    expect(() => reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:item.id,expectedRevision:item.revision,decision:'deleted'})).toThrow()
    expect(() => reviewNeuralMemory('b',{expectedAccountId:'a',memoryId:item.id,expectedRevision:latest.revision,decision:'deleted'})).toThrow()
    reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:item.id,expectedRevision:latest.revision,decision:'deleted'})
    expect(listNeuralLibrary('a',query).total).toBe(0)
    expect(aiStudioRepository.getMemoryItem(item.id,'a')?.memoryValue).toEqual({})
  })
  it('não confirma conteúdo legado que a UI não pode mostrar integralmente', () => {
    const memory=aiStudioRepository.recordMemoryItem({ownerUserId:'a',scope:'user',category:'teste',memoryKey:'legado',memoryValue:{rule:'visível',secret:'oculto'}})
    const shown=listNeuralLibrary('a',query).items[0]!
    expect(shown.reviewable).toBe(false)
    expect(JSON.stringify(shown)).not.toContain('oculto')
    expect(() => reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:memory.id,expectedRevision:shown.revision,decision:'confirmed'})).toThrow()
  })
  it('bloqueia escopo ambíguo quando outro dono aparece depois da listagem',()=>{
    const item=createNeuralMemory('a',{...input,scope:'project',targetId:'song-a'})
    db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('conflict','b','song-a','mara',now,now)
    expect(() => listNeuralLibrary('a',{...query,scope:'project',targetId:'song-a'})).toThrow()
    expect(() => reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:item.id,expectedRevision:item.revision,decision:'confirmed'})).toThrow()
  })
  it('desativação impede leitura e mutação sem eliminar dados',()=>{
    const item=createNeuralMemory('a',input)
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:false})
    expect(() => listNeuralLibrary('a',query)).toThrow()
    expect(() => createNeuralMemory('a',input)).toThrow()
    expect(aiStudioRepository.getMemoryItem(item.id,'a')?.status).toBe('candidate')
  })
  it('não expõe registros do proprietário legado ou de outras contas',()=>{
    for (const ownerUserId of ['b','local_default']) aiStudioRepository.recordMemoryItem({ownerUserId,scope:'user',category:'teste',memoryKey:ownerUserId,memoryValue:{rule:'privada'}})
    expect(listNeuralLibrary('a',query).total).toBe(0)
  })
})
