import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { isNeuralContextEnabled, isNeuralContinuityEnabled, setNeuralEnabled, setNeuralFeature, setNeuralContinuityEnabled } from './NeuralAccessPolicy'
import { readNeuralVisionCatalog } from './NeuralVisionCatalog'
let db: AppDatabase
vi.mock('../../db/database', () => ({ getDb: () => db, requestDatabasePersistSoon: () => true }))
const now = '2026-12-19T12:00:00.000Z'
function seed(owner: string) {
  const c='channel-'+owner,p='song-'+owner,e='editor-'+owner
  db.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run(c,c,now,now)
  db.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(c+'-profile',owner,c,c,now,now)
  db.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(p,p,c,now,now)
  db.prepare('INSERT INTO editor_projects(id,name,music_project_id,channel_id,timeline_version,timeline_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(e,e,p,c,1,'{}',now,now)
  db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(p+'-run',owner,p,c,e,now,now)
}
function asset(owner:string,id:string) {
  db.prepare('INSERT INTO editor_assets(id,project_id,kind,name,source_path,duration,width,height,fps,has_audio,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,'editor-'+owner,'video',id+'.mp4','/nonexistent/private/'+owner,6,1920,1080,24,1,now)
}
const input={expectedAccountId:'a',editorProjectId:'editor-a'}
const enable=()=>setNeuralFeature('a',{expectedAccountId:'a',feature:'vision',enabled:true})
describe('Neural Vision — inventário de metadados registrados',()=>{
  beforeEach(async()=>{
    db=await createIsolatedTestDb();seed('a');seed('b');asset('a','clip-a');asset('b','clip-b')
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:true})
  })
  it('exige opt-in separado e conta esperada; desativação invalida acesso',()=>{
    expect(()=>readNeuralVisionCatalog('a',input)).toThrow()
    setNeuralFeature('a',{expectedAccountId:'a',feature:'context',enabled:true})
    setNeuralContinuityEnabled('a',{expectedAccountId:'a',enabled:true})
    expect(enable().visionEnabled).toBe(true)
    expect(isNeuralContextEnabled('a')).toBe(true)
    expect(isNeuralContinuityEnabled('a')).toBe(true)
    expect(()=>readNeuralVisionCatalog('b',input)).toThrow()
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:false})
    expect(()=>readNeuralVisionCatalog('a',input)).toThrow()
    expect(setNeuralEnabled('a',{expectedAccountId:'a',enabled:true}).visionEnabled).toBeUndefined()
  })
  it('retorna somente metadados do editor autorizado, sem caminho ou inspeção',()=>{
    enable()
    const result=readNeuralVisionCatalog('a',input)
    expect(result.editors.map(e=>e.id)).toEqual(['editor-a'])
    expect(result.assets).toEqual([{id:'clip-a',name:'clip-a.mp4',kind:'video',durationSec:6,width:1920,height:1080,fps:24,hasAudio:true,inspection:'metadata_only_uninspected'}])
    expect(JSON.stringify(result)).not.toContain('/nonexistent')
    expect(()=>readNeuralVisionCatalog('a',{...input,editorProjectId:'editor-b'})).toThrow()
    db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('conflict','b','song-a','channel-a','editor-a',now,now)
    expect(()=>readNeuralVisionCatalog('a',input)).toThrow()
  })
  it('pagina a lista sem abrir arquivos físicos',()=>{
    enable()
    for(let i=0;i<40;i++)asset('a','asset-'+i)
    const first=readNeuralVisionCatalog('a',input)
    expect(first.total).toBe(41);expect(first.assets).toHaveLength(40);expect(first.nextOffset).toBe(40)
    const last=readNeuralVisionCatalog('a',{...input,offset:40})
    expect(last.assets).toHaveLength(1);expect(last.nextOffset).toBeNull()
  })
})
