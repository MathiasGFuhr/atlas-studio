import { beforeEach,describe,expect,it,vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createEmptyTimeline,insertAssetClip,trimClip,moveClip } from '../../../shared/editor/timelineOps'
import { editorRepository,computeEditorTimelineHash } from '../../repositories/editorRepository'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled,setNeuralFeature } from './NeuralAccessPolicy'
import { beginManualObservation,detectManualTrim,observeCommittedManualEdit } from './NeuralLearningService'
import { listNeuralLibrary,reviewNeuralMemory } from './NeuralMemoryLibrary'
import { retrieveNeuralContext } from './NeuralRetrievalService'
import { trackEditorExecution } from '../editor/EditorExecutionFence'
let db:AppDatabase
const identity=vi.hoisted(()=>vi.fn(async()=> 'a'))
vi.mock('../../db/database',()=>({getDb:()=>db,requestDatabasePersistSoon:()=>true}))
vi.mock('./NeuralIdentity',()=>({resolveNeuralOwner:identity}))
const now='2026-12-19T12:00:00.000Z'
const scope={expectedAccountId:'a',scope:'project' as const,targetId:'song'}
const opt=(enabled:boolean)=>setNeuralFeature('a',{expectedAccountId:'a',feature:'learning',enabled})
function makeTimeline(){
  let t=createEmptyTimeline()
  for(let i=0;i<4;i++) t=insertAssetClip(t,{id:'asset-'+i,kind:'video',duration:8}).timeline
  return t
}
async function shorten(index:number,delta=2) {
  const before=editorRepository.getProject('editor')!
  const auth=await beginManualObservation('editor',computeEditorTimelineHash(before.timeline))
  const clip=before.timeline.clips[index]!
  const after=editorRepository.updateProject('editor',{timeline:trimClip(before.timeline,clip.id,'end',clip.start+clip.outPoint-clip.inPoint-delta)})
  observeCommittedManualEdit(auth,after)
  return {auth,after}
}
describe('Neural Learning — hipótese a partir de ajustes manuais persistidos',()=>{
  beforeEach(async()=>{
    db=await createIsolatedTestDb(); identity.mockResolvedValue('a')
    db.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('channel','Cantor',now,now)
    db.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('artist','a','channel','Cantor',now,now)
    db.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run('song','Song','channel',now,now)
    db.prepare('INSERT INTO editor_projects(id,name,music_project_id,channel_id,timeline_version,timeline_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run('editor','Editor','song','channel',1,JSON.stringify(makeTimeline()),now,now)
    db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('run','a','song','channel','editor',now,now)
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:true})
  })
  it('aceita apenas trim isolado de plano visual',()=>{
    const before=makeTimeline(), clip=before.clips[0]!
    expect(detectManualTrim(before,trimClip(before,clip.id,'end',6))).toEqual({clipId:clip.id,pattern:'shorter'})
    expect(detectManualTrim(before,moveClip(before,clip.id,{start:3}))).toBeNull()
    expect(detectManualTrim(before,{...before,clips:before.clips.map(c=>({...c,outPoint:4}))})).toBeNull()
    expect(detectManualTrim({...before,clips:before.clips.map(c=>({...c,locked:true}))},before)).toBeNull()
  })
  it('três clipes distintos geram uma candidata, nunca uma preferência confirmada',async()=>{
    opt(true)
    await shorten(0); await shorten(0,1); await shorten(1)
    expect(listNeuralLibrary('a',scope).total).toBe(0)
    await shorten(2)
    const candidate=listNeuralLibrary('a',scope).items[0]!
    expect(candidate).toMatchObject({status:'candidate',sourceKind:'manual_edit',editable:true,reviewable:true})
    setNeuralFeature('a',{expectedAccountId:'a',feature:'context',enabled:true})
    const input={editorProjectId:'editor',userText:'planos cortes concisos música',scopes:['edit']}
    expect(retrieveNeuralContext('a',input)).toBeNull()
    reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:candidate.id,expectedRevision:candidate.revision,decision:'confirmed'})
    expect(retrieveNeuralContext('a',input)?.receipt.selected[0]?.id).toBe(candidate.id)
    await shorten(3)
    expect(listNeuralLibrary('a',scope).total).toBe(1)
  })
  it('undo sem testemunho invalida candidata e revisão com token antigo; sem rebaixar confirmadas',async()=>{
    opt(true)
    const initial=editorRepository.getProject('editor')!.timeline
    await shorten(0);await shorten(1);await shorten(2)
    const item=listNeuralLibrary('a',scope).items[0]!
    expect(item.reviewable).toBe(true)
    // Undo/restore can originate outside the manual trim observer.
    editorRepository.updateProject('editor',{timeline:initial})
    const stale=listNeuralLibrary('a',scope).items[0]!
    expect(stale).toMatchObject({evidenceStale:true,reviewable:false,editable:false})
    expect(()=>reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:item.id,expectedRevision:item.revision,decision:'confirmed'})).toThrow('evidência')
    expect(stale.status).toBe('candidate')
    // New genuine observations can re-establish evidence for this same hypothesis.
    await shorten(0);await shorten(1);await shorten(2)
    const current=listNeuralLibrary('a',scope).items[0]!
    expect(current.reviewable).toBe(true)
    reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:current.id,expectedRevision:current.revision,decision:'confirmed'})
    editorRepository.updateProject('editor',{timeline:initial})
    expect(listNeuralLibrary('a',scope).items[0]).toMatchObject({status:'confirmed',reviewable:true})
  })
  it('não usa trims desfeitos para alcançar o limiar de três planos',async()=>{
    opt(true)
    const initial=editorRepository.getProject('editor')!.timeline
    await shorten(0);await shorten(1)
    editorRepository.updateProject('editor',{timeline:initial})
    await shorten(2);await shorten(3)
    expect(listNeuralLibrary('a',scope).total).toBe(0)
  })
  it('off, conta divergente, hash divergente, e executor ativo não observam',async()=>{
    const before=editorRepository.getProject('editor')!, base=computeEditorTimelineHash(before.timeline)
    expect(await beginManualObservation('editor',base)).toBeNull()
    opt(true)
    expect(await beginManualObservation('editor','a'.repeat(64))).toBeNull()
    identity.mockResolvedValue('b')
    expect(await beginManualObservation('editor',base)).toBeNull()
    identity.mockResolvedValue('a')
    const release=trackEditorExecution('editor','active')
    try{expect(await beginManualObservation('editor',base)).toBeNull()}finally{release()}
  })
  it('revogar e reativar invalida testemunho antigo e não recria hipótese rejeitada',async()=>{
    opt(true)
    const before=editorRepository.getProject('editor')!
    const auth=await beginManualObservation('editor',computeEditorTimelineHash(before.timeline))
    opt(false);opt(true)
    const clip=before.timeline.clips[0]!
    const after=editorRepository.updateProject('editor',{timeline:trimClip(before.timeline,clip.id,'end',6)})
    observeCommittedManualEdit(auth,after)
    expect(db.prepare("SELECT value FROM app_settings WHERE key LIKE 'atlas_neural:v1:learning:%'").get()).toBeFalsy()
    await shorten(1);await shorten(2);await shorten(3)
    const item=listNeuralLibrary('a',scope).items[0]!
    reviewNeuralMemory('a',{expectedAccountId:'a',memoryId:item.id,expectedRevision:item.revision,decision:'dismissed'})
    opt(false);opt(true)
    await shorten(1,1);await shorten(2,1);await shorten(3,1)
    expect(listNeuralLibrary('a',scope).total).toBe(0)
  })
})
