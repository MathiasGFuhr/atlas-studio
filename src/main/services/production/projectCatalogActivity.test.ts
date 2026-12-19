import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { getDb, initDatabase } from '../../db/database'
import { projectRepository } from '../../repositories/projectRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { productionCenterRepository } from '../../repositories/productionCenterRepository'
import { emptyProductionCenter } from '../../../shared/productionCenter'
import { getProjectCatalogActivity } from './projectCatalogActivity'

const now = '2026-12-19T12:00:00.000Z'
beforeAll(async()=> { await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!) })
function project(name:string,workspace:'music'|'flow'='music',folder:string|null=null) {
  return projectRepository.create({name,workspace,projectType:'music',projectFolderPath:folder})
}
function flowBatch(projectId:string,status='running') {
  const id=randomUUID()
  getDb().prepare('INSERT INTO flow_video_batches(id,project_id,status,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,projectId,status,now,now)
  return id
}
function scene(projectId:string,batchId:string,status:string,mode='image_only',frame:string|null=null,deleted:string|null=null) {
  const id=randomUUID()
  getDb().prepare('INSERT INTO flow_video_scenes(id,project_id,batch_id,scene_number,mode,status,use_approved_image_id,deleted_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id,projectId,batchId,1,mode,status,frame,deleted,now,now)
  return id
}
function comfy(projectId:string,status:string,jobs:string[]) {
  const id=randomUUID()
  getDb().prepare('INSERT INTO comfy_batches(id,project_id,output_dir,status,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id,projectId,'D:/output',status,now,now)
  const stmt=getDb().prepare('INSERT INTO comfy_jobs(id,batch_id,ref_id,scene_number,image_path,audio_path,duration,seed,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
  jobs.forEach((state,i)=>stmt.run(randomUUID(),id,randomUUID(),i+1,'D:/image.png','D:/audio.wav',8,123,state,now,now))
  return id
}
describe('Atividade dos cards por projeto — filas locais',()=>{
  it('distingue geração e fila LipSync, ignora conclusão, erro, cancelamento e espera pausada',()=>{
    const a=project('Mesmo nome'),b=project('Mesmo nome')
    const batch=comfy(a.id,'running',['uploading','queued','downloading','pending','pending','done','error','canceled'])
    comfy(a.id,'paused',['pending'])
    comfy(b.id,'canceled',['queued'])
    expect(getProjectCatalogActivity()[a.id]?.lipsync).toEqual({running:3,queued:2})
    expect(getProjectCatalogActivity()[b.id]).toBeUndefined()
    getDb().prepare("UPDATE comfy_batches SET status='paused' WHERE id=?").run(batch)
    expect(getProjectCatalogActivity()[a.id]?.lipsync).toEqual({running:3,queued:0})
    getDb().prepare("UPDATE comfy_jobs SET status='done' WHERE batch_id=?").run(batch)
    expect(getProjectCatalogActivity()[a.id]).toBeUndefined()
  })
  it('mostra a fase real de imagem e vídeo no Flow vinculado mesmo com LipSync simultâneo',()=>{
    const a=project('Música'),b=project('Música'),f=project('Flow','flow')
    productionCenterRepository.mutate(a.id,{kind:'link_flow',flowProjectId:f.id})
    const batch=flowBatch(f.id)
    scene(f.id,batch,'generating_image','image_then_animate')
    scene(f.id,batch,'generating_image')
    scene(f.id,batch,'generating_video','image_then_animate')
    scene(f.id,batch,'queued','image_only')
    scene(f.id,batch,'queued','direct_video')
    scene(f.id,batch,'queued','image_then_animate','approved-frame')
    scene(f.id,batch,'queued','image_then_animate')
    for(const state of ['draft','waiting_image_approval','completed','failed','paused','cancelled']) scene(f.id,batch,state)
    scene(f.id,batch,'generating_image','image_only',null,now)
    comfy(a.id,'running',['pending'])
    expect(getProjectCatalogActivity()[a.id]).toEqual({lipsync:{running:0,queued:1},images:{running:2,queued:2},videos:{running:1,queued:2}})
    expect(getProjectCatalogActivity()[b.id]).toBeUndefined()
    expect(getProjectCatalogActivity()[f.id]).toBeUndefined()
    getDb().prepare("UPDATE flow_video_batches SET status='paused' WHERE id=?").run(batch)
    expect(getProjectCatalogActivity()[a.id]?.images).toEqual({running:2,queued:0})
    expect(getProjectCatalogActivity()[a.id]?.videos).toEqual({running:1,queued:0})
    getDb().prepare("UPDATE flow_video_scenes SET status='completed' WHERE batch_id=?").run(batch)
    expect(getProjectCatalogActivity()[a.id]).toEqual({lipsync:{running:0,queued:1}})
  })
  it('reconhece vínculos herdados do Editor e o Flow legado na mesma pasta sem usar nomes',()=>{
    const a=project('Montagem A'),f=project('Flow A','flow')
    const ed=editorRepository.createProject({name:'Montagem A',aspect:'16:9',musicProjectId:a.id})
    getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('editor_atlas_flow_v1:link:'+ed.id,JSON.stringify(f.id))
    scene(f.id,flowBatch(f.id),'generating_video','direct_video')
    const b=project('Mesmo nome','music','D:/Atlas/unique-b'),fb=project('Outro título','flow','d:/atlas/unique-b')
    scene(fb.id,flowBatch(fb.id),'generating_image')
    const other=project('Mesmo nome','music','D:/Atlas/other-b')
    expect(getProjectCatalogActivity()[a.id]?.videos).toEqual({running:1,queued:0})
    expect(getProjectCatalogActivity()[b.id]?.images).toEqual({running:1,queued:0})
    expect(getProjectCatalogActivity()[other.id]).toBeUndefined()
    const duplicate=project('Duplicado','music','D:/Atlas/unique-b')
    expect(getProjectCatalogActivity()[b.id]).toBeUndefined()
    expect(getProjectCatalogActivity()[duplicate.id]).toBeUndefined()
  })
  it('não usa a pasta quando existe vínculo explícito de outro projeto ou vínculo em conflito',()=>{
    const a=project('Dono'),b=project('Outro','music','D:/Atlas/claimed-c'),f=project('Flow','flow','D:/Atlas/claimed-c')
    productionCenterRepository.mutate(a.id,{kind:'link_flow',flowProjectId:f.id})
    scene(f.id,flowBatch(f.id),'generating_image')
    expect(getProjectCatalogActivity()[a.id]?.images).toEqual({running:1,queued:0})
    expect(getProjectCatalogActivity()[b.id]).toBeUndefined()
    getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('production_center:v1:'+b.id,JSON.stringify({...emptyProductionCenter(),flowProjectId:f.id}))
    expect(getProjectCatalogActivity()[a.id]).toBeUndefined()
    expect(getProjectCatalogActivity()[b.id]).toBeUndefined()
  })
  it('respeita pausa do Flow e registros legados diretamente no projeto musical',()=>{
    const a=project('Direto'),batch=flowBatch(a.id)
    scene(a.id,batch,'queued','direct_video')
    scene(a.id,batch,'generating_image')
    getDb().prepare("UPDATE projects SET flow_status='paused' WHERE id=?").run(a.id)
    expect(getProjectCatalogActivity()[a.id]).toEqual({images:{running:1,queued:0}})
  })
})
