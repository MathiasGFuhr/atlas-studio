import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { toSceneDraft, type SceneDraft } from '../../../shared/atlasPreview/contracts'

const mocks=vi.hoisted(()=>({
  root:'',audio:'',created:0,
  createBatch:vi.fn(),getBatch:vi.fn(),getScene:vi.fn(),addScene:vi.fn(),startBatch:vi.fn(),approve:vi.fn(),register:vi.fn(),
  musicPlan:vi.fn(),cast:vi.fn(),source:vi.fn(),track:vi.fn(),projects:vi.fn(),tracks:vi.fn()
}))
vi.mock('../../paths',()=>({getUserDataPath:()=>mocks.root}))
vi.mock('../../repositories/projectRepository',()=>({projectRepository:{get:mocks.source,list:mocks.projects,create:()=>{mocks.created++;return{id:'isolated-flow'}}}}))
vi.mock('../../repositories/musicRepository',()=>({musicRepository:{get:mocks.track,list:mocks.tracks}}))
vi.mock('../../repositories/flowImagesRegistry',()=>({flowImagesRegistry:{registerImage:mocks.register}}))
vi.mock('../../repositories/flowVideoRepository',()=>({flowVideoRepository:{getBatch:mocks.getBatch,getScene:mocks.getScene}}))
vi.mock('../flow/video/FlowVideoQueueService',()=>({flowVideoQueueService:{createBatch:mocks.createBatch,addScene:mocks.addScene,startBatch:mocks.startBatch,approveSceneImage:mocks.approve}}))
vi.mock('../liveDirector/LiveDirectorService',()=>({readArtistCastForChannel:mocks.cast}))
vi.mock('../media/localImageUrl',()=>({toAtlasMediaUrl:(f:string)=>f}))
vi.mock('../editor/editorMedia',()=>({buildWaveform:vi.fn()}))
vi.mock('../audio/audioProbe',()=>({probeAudioDuration:async()=>10}))
vi.mock('../flow/FlowMusicPlanService',()=>({getFlowMusicSnapshot:()=>({plan:mocks.musicPlan()}),analyzeFlowMusic:vi.fn()}))
import { catalogPreview, createPreview, patchPreview, generatePreviewImages, syncPreview,startAutomaticPreview,pauseAutomaticPreview,resumeAutomaticPreview } from './AtlasPreviewService'

let remoteScenes:any[]
beforeEach(()=>{
  vi.resetAllMocks()
  mocks.root=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-preview-test-'))
  mocks.audio=path.join(mocks.root,'original.wav');fs.writeFileSync(mocks.audio,'test audio')
  mocks.created=0
  remoteScenes=[]
  mocks.source.mockReturnValue({id:'source',workspace:'music',channelId:'channel',channelName:'Artista',name:'Show'})
  mocks.track.mockReturnValue({id:'track',projectId:'source',name:'Música',originalPath:mocks.audio})
  mocks.cast.mockReturnValue(null)
  mocks.projects.mockReturnValue([])
  mocks.tracks.mockReturnValue([])
  const batch=()=>({id:'batch',projectId:'isolated-flow',scenes:[...remoteScenes]})
  mocks.createBatch.mockImplementation(batch);mocks.getBatch.mockImplementation(batch)
  mocks.getScene.mockImplementation(id=>remoteScenes.find(s=>s.id===id))
  mocks.register.mockImplementation(i=>({id:i.localPath}))
  mocks.addScene.mockImplementation((_id,payload)=>{remoteScenes.push({id:'flow-'+remoteScenes.length,projectId:'isolated-flow',batchId:'batch',mode:'image_only',status:'draft',assets:[],jobs:[],payload});return batch()})
  mocks.startBatch.mockImplementation(async(_id,opts)=>{for(const scene of remoteScenes.filter(s=>opts.onlySceneIds.includes(s.id)))scene.status='queued';return batch()})
  mocks.approve.mockResolvedValue(batch())
})
afterEach(()=>{vi.useRealTimers();fs.rmSync(mocks.root,{recursive:true,force:true})})
async function newScene(){
 const p=await createPreview({projectId:'source',trackId:'track',mode:'manual',importLive:false})
 const layout=p.layouts[0]
 const scene:SceneDraft={track:'singer',title:'Cantor',start:0,end:10,imagePrompt:'Plano frontal',videoPrompt:'Dolly',engine:'comfy',layoutId:layout.id,cameraId:layout.cameras[0].id,referenceIds:[],motion:[],locked:false}
 return patchPreview(p.id,p.revision,{kind:'addScene',scene})
}
function finish(index:number){
 const remote=remoteScenes[index],file=path.join(mocks.root,'frame'+index+'.png')
 fs.writeFileSync(file,Buffer.from([137,80,78,71,13,10,26,10]))
 remote.status='waiting_image_approval';remote.assets=[{id:'image'+index,kind:'generated_image',approvalStatus:'pending',filePath:file}]
 remote.jobs=[{step:'image',status:'completed'}]
}
describe('isolated Preview integration with mocked Flow',()=>{
 it('includes newly created music projects before importing a track and keeps existing project tracks',()=>{
  mocks.projects.mockReturnValue([
    {id:'new',name:'Novo clipe',channelName:'Artista'},
    {id:'source',name:'Show',channelName:'Artista'}
  ])
  mocks.tracks.mockImplementation(({projectId})=>projectId==='source'?[{id:'track',name:'Música',duration:10}]:[])
  const catalog=catalogPreview()
  expect(mocks.projects).toHaveBeenCalledWith({workspace:'music'})
  expect(catalog.sources).toEqual([
    {id:'new',name:'Novo clipe',channelName:'Artista',tracks:[]},
    {id:'source',name:'Show',channelName:'Artista',tracks:[{id:'track',name:'Música',duration:10}]}
  ])
  expect(mocks.createBatch).not.toHaveBeenCalled()
 })
 it('creates a separate image-only job with one spatial guide, preserves master and regenerates independently',async()=>{
  let p=await newScene()
  expect(mocks.createBatch).not.toHaveBeenCalled()
  expect(p.masterPath).not.toBe(mocks.audio)
  await expect(generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,false)).rejects.toThrow(/direito/)
  expect(mocks.addScene).not.toHaveBeenCalled()
  p=await generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  expect(mocks.createBatch).toHaveBeenCalledWith(expect.objectContaining({projectId:'isolated-flow',mode:'image_only',approvalPolicy:'manual',concurrency:3}))
  expect(mocks.addScene).toHaveBeenCalledWith('batch',expect.objectContaining({mode:'image_only',imagePrompt:expect.stringContaining('Spatial layout reference'),refOverrides:expect.objectContaining({selectionMode:'exact',includeIds:[expect.stringContaining('guides')]})}))
  expect(p.scenes[0].generation?.status).toBe('queued')
  finish(0);p=syncPreview(p.id)
  expect(p.scenes[0].generation?.status).toBe('ready')
  const first=p.scenes[0].images[0].id
  p=await patchPreview(p.id,p.revision,{kind:'selectImage',sceneId:p.scenes[0].id,imageId:first})
  p=await patchPreview(p.id,p.revision,{kind:'approve'})
  expect(p.approvedRevision).toBe(p.revision)
  const id=p.scenes[0].id,d=toSceneDraft(p.scenes[0])
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:id,scene:{...d,imagePrompt:'Close do cantor'}})
  expect(p.approvedRevision).toBeNull()
  p=await generatePreviewImages(p.id,p.revision,[id],true,true)
  finish(1);p=syncPreview(p.id)
  expect(p.scenes[0].chosenImageId).toBe(first)
  expect(p.scenes[0].images).toHaveLength(2)
  expect(p.scenes[0].start).toBe(0)
  expect(p.scenes[0].end).toBe(10)
  expect(mocks.created).toBe(1)
  expect(fs.readFileSync(mocks.audio,'utf8')).toBe('test audio')
  expect(mocks.startBatch).toHaveBeenCalledTimes(2)
 })
 it('persists timeline-only moves and trims without regenerating or invalidating a chosen image',async()=>{
  let p=await newScene()
  const id=p.scenes[0].id
  p=await generatePreviewImages(p.id,p.revision,[id],true,true)
  finish(0);p=syncPreview(p.id)
  p=await patchPreview(p.id,p.revision,{kind:'selectImage',sceneId:id,imageId:p.scenes[0].images[0].id})
  p=await patchPreview(p.id,p.revision,{kind:'approve'})
  const original=p.scenes[0],approved=p.revision
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:id,scene:{...toSceneDraft(original),start:1,end:5}})
  expect(p.revision).toBe(approved+1)
  expect(p.approvedRevision).toBeNull()
  expect(p.scenes[0]).toMatchObject({id,start:1,end:5,inputRevision:original.inputRevision,chosenImageId:original.chosenImageId,images:original.images})
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:id,scene:{...toSceneDraft(p.scenes[0]),start:3,end:7}})
  expect(syncPreview(p.id).scenes[0]).toMatchObject({id,start:3,end:7,inputRevision:original.inputRevision,chosenImageId:original.chosenImageId})
  expect(mocks.startBatch).toHaveBeenCalledTimes(1)
  expect(p.masterPath).toBeTruthy()
  p=await patchPreview(p.id,p.revision,{kind:'addScene',scene:{...toSceneDraft(original),title:'Vizinha',start:7,end:10}})
  await expect(patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:id,scene:{...toSceneDraft(p.scenes[0]),end:8}})).rejects.toThrow(/outra cena/)
  expect(syncPreview(p.id).scenes.find(s=>s.id===id)?.end).toBe(7)
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:id,scene:{...toSceneDraft(p.scenes[0]),locked:true}})
  await expect(patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:id,scene:{...toSceneDraft(p.scenes[0]),start:2}})).rejects.toThrow(/Destrave/)
 })
 it('copies a saved Live Director plan and frames without modifying original source files',async()=>{
  const dir=path.join(mocks.root,'live-director')
  fs.mkdirSync(dir,{recursive:true})
  const frame=path.join(dir,'original-frame.png');fs.writeFileSync(frame,'image fixture')
  const original=JSON.stringify({schemaVersion:1,projectId:'source',trackId:'track',references:[],direction:{
    layerA:[{cutNumber:1,startSec:0,endSec:10,requiresLipSync:true,cameraId:'CAM 1',imagePrompt:'LD original',videoPrompt:'',referenceIds:[],frameImagePath:frame,approved:true}],
    layerB:[{kind:'audience_singing',title:'Plateia',startSec:2,endSec:4,imagePrompt:'Plateia',videoPrompt:'',engine:'atlas_flow',referenceIds:[],approved:false}]
  }})
  const file=path.join(dir,'source.json');fs.writeFileSync(file,original)
  let p=await createPreview({projectId:'source',trackId:'track',mode:'manual',importLive:true})
  expect(p.scenes).toHaveLength(2)
  const singer=p.scenes.find(s=>s.track==='singer')!
  expect(singer.chosenImageId).toBeTruthy()
  expect(singer.images[0].path).not.toBe(frame)
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:singer.id,scene:{...toSceneDraft(singer),imagePrompt:'Preview alterado'}})
  expect(p.scenes[0].imagePrompt).toBe('Preview alterado')
  expect(fs.readFileSync(file,'utf8')).toBe(original)
  expect(fs.readFileSync(frame,'utf8')).toBe('image fixture')
  expect(mocks.createBatch).not.toHaveBeenCalled()
 })
 it('preserves a locked layout entity and invalidates approval after a new revision',async()=>{
  let p=await newScene()
  let layout=structuredClone(p.layouts[0]);layout.entities[0].locked=true
  p=await patchPreview(p.id,p.revision,{kind:'layout',layout,applyToUnlocked:true})
  layout=structuredClone(p.layouts.at(-1)!);layout.entities[0].position.x+=1
  await expect(patchPreview(p.id,p.revision,{kind:'layout',layout,applyToUnlocked:true})).rejects.toThrow(/Destrave/)
  expect(syncPreview(p.id).layouts).toHaveLength(2)
  expect(syncPreview(p.id).scenes[0].layoutId).toBe(p.layoutId)
 })
 it('allows explicit reattempt after rejected dispatch without silently starting video',async()=>{
  let p=await newScene()
  mocks.startBatch.mockRejectedValueOnce(new Error('Provedor desconectado'))
  await expect(generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)).rejects.toThrow('Provedor desconectado')
  p=syncPreview(p.id)
  expect(p.scenes[0].generation?.status).toBe('failed')
  expect(p.scenes[0].generation?.error).toBe('Provedor desconectado')
  p=await generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  expect(p.scenes[0].generation?.status).toBe('queued')
  expect(mocks.addScene.mock.calls.every(([,s])=>s.mode==='image_only')).toBe(true)
 })
})

describe('automatic Atlas Preview (no actual Flow or video calls)',()=>{
 const config={formation:'duo',secondaryChannelId:'second',withBand:true,presentation:'show',audience:true,brief:'Country gospel ao ar livre',engine:'flow'} as const
 function castFixture(){
   const primary=path.join(mocks.root,'primary.png'),second=path.join(mocks.root,'second.png'),band=path.join(mocks.root,'band.png')
   for(const f of [primary,second,band])fs.writeFileSync(f,'fixture')
   mocks.cast.mockImplementation(id=>({channelId:id,stageName:id==='second'?'Segundo':'Artista',characterSheetPath:id==='second'?second:primary,bandSheetPath:band,bandMembers:[{name:'Baterista',instrument:'Bateria'},{name:'Viola',instrument:'Violão'}],musicalStyleNotes:'Country gospel'}))
   mocks.musicPlan.mockReturnValue({durationSec:10,bpm:95,cuts:[
     {sceneNumber:1,editStartSec:0,editEndSec:3,intervalClass:'instrumental',requiresLipSync:false,section:'Intro',editorialLyricExcerpt:''},
     {sceneNumber:2,editStartSec:3,editEndSec:6.5,intervalClass:'lead_vocal',requiresLipSync:true,section:'Refrão',editorialLyricExcerpt:'Esperança'},
     {sceneNumber:3,editStartSec:6.5,editEndSec:10,intervalClass:'instrumental',requiresLipSync:false,section:'Solo',editorialLyricExcerpt:''},
   ]})
 }
 it('creates dependent references, then fills all four lanes in image-only waves of at most 3, without approving frames',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,config,true,true)
   expect(p.automation?.status).toBe('analyzing')
   expect(p.layouts.at(-1)!.entities.filter(e=>e.kind==='singer')).toHaveLength(2)
   expect(p.layouts.at(-1)!.entities.filter(e=>e.kind==='prop')).toHaveLength(2)
   await vi.advanceTimersByTimeAsync(1)
   p=syncPreview(p.id)
   expect(new Set(p.scenes.map(s=>s.track))).toEqual(new Set(['broll','singer','audience','band']))
   expect(p.scenes.every(s=>s.generation===null)).toBe(true)
   expect(p.automation?.references.map(r=>r.key)).toEqual(['singer','singer2','duo','band','microphone','stage','audience','front','rear','left','right'])
   for(let i=0;i<24&&p.automation?.status!=='review';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let index=0;index<remoteScenes.length;index++)if(remoteScenes[index].status==='queued')finish(index)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   expect(p.automation?.references.every(r=>r.status==='ready'&&r.referenceId)).toBe(true)
   expect(p.scenes.every(s=>s.images.length===1&&s.chosenImageId===null&&s.generation?.status==='ready')).toBe(true)
   expect(p.approvedRevision).toBeNull()
   expect(mocks.startBatch.mock.calls.every(([,o])=>o.onlySceneIds.length<=3&&o.confirmedPaidRun===true)).toBe(true)
   expect(mocks.addScene.mock.calls.every(([,o])=>o.mode==='image_only'&&o.refOverrides.includeIds.length<=4)).toBe(true)
   expect(mocks.approve).not.toHaveBeenCalled()
   p=await patchPreview(p.id,p.revision,{kind:'approveDisplayed'})
   p=await patchPreview(p.id,p.revision,{kind:'approve'})
   expect(p.approvedRevision).toBe(p.revision)
 })
 it('does not start generation without consent, or overwrite existing artistic direction',async()=>{
   castFixture()
   const p=await newScene()
   await expect(startAutomaticPreview(p.id,p.revision,config,false,true)).rejects.toThrow(/Confirme/)
   await expect(startAutomaticPreview(p.id,p.revision,config,true,true)).rejects.toThrow(/direção manual/)
   expect(mocks.startBatch).not.toHaveBeenCalled()
 })
 it('generates a solo studio preview without crowd or band references or scenes',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,withBand:false,presentation:'studio',audience:false},true,true)
   expect(p.automation!.references.map(r=>r.key)).not.toContain('audience')
   expect(p.automation!.references.map(r=>r.key)).not.toContain('band')
   expect(p.automation!.references.map(r=>r.key)).not.toContain('singer2')
   await vi.advanceTimersByTimeAsync(1)
   p=syncPreview(p.id)
   expect(p.scenes.every(s=>s.track==='singer'||s.track==='broll')).toBe(true)
   expect(p.scenes.every(s=>s.imagePrompt.includes('No audience anywhere'))).toBe(true)
   p=pauseAutomaticPreview(p.id,p.revision)
   await vi.advanceTimersByTimeAsync(1800)
   expect(remoteScenes).toHaveLength(0)
 })
 it('does not retry an uncertain provider submission without reconciliation',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   mocks.startBatch.mockImplementationOnce(async()=>{remoteScenes[0].status='paused';remoteScenes[0].jobs=[{step:'image',reconciliationRequired:true,status:'running'}];throw new Error('Resposta incerta')})
   p=await startAutomaticPreview(p.id,p.revision,config,true,true)
   await vi.advanceTimersByTimeAsync(1801)
   p=syncPreview(p.id)
   expect(p.automation?.status).toBe('failed')
   expect(p.automation?.references.some(r=>r.status==='uncertain')).toBe(true)
   expect(()=>resumeAutomaticPreview(p.id,p.revision,true,true)).toThrow(/Reconcilie/)
   await vi.advanceTimersByTimeAsync(10000)
   expect(mocks.startBatch).toHaveBeenCalledTimes(1)
 })
 it('pauses between waves, reconciles completed images and explicitly resumes without duplicating references',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,config,true,true)
   await vi.advanceTimersByTimeAsync(1801)
   expect(remoteScenes).toHaveLength(3)
   p=syncPreview(p.id);p=pauseAutomaticPreview(p.id,p.revision)
   expect(p.automation?.status).toBe('paused')
   for(let i=0;i<3;i++)finish(i)
   await vi.advanceTimersByTimeAsync(3600)
   expect(remoteScenes).toHaveLength(3)
   p=resumeAutomaticPreview(p.id,p.revision,true,true)
   for(let i=0;i<24&&p.automation?.status!=='review';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let index=0;index<remoteScenes.length;index++)if(remoteScenes[index].status==='queued')finish(index)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   expect(remoteScenes.length).toBe(p.automation!.references.length+p.scenes.length)
 })
})
