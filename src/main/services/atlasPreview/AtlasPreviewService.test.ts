import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { SHOT_ANGLES } from '../../../shared/atlasPreview/shotAngles'
import { STAGE_NAME_MAX_LENGTH, StageLayoutSchema, toSceneDraft, type SceneDraft } from '../../../shared/atlasPreview/contracts'

const mocks=vi.hoisted(()=>({
  root:'',audio:'',created:0,duration:10,
  createBatch:vi.fn(),getBatch:vi.fn(),getScene:vi.fn(),addScene:vi.fn(),startBatch:vi.fn(),approve:vi.fn(),register:vi.fn(),
  reconcileSceneImage:vi.fn(),acknowledgeSceneReconciliation:vi.fn(),
  removeProject:vi.fn(),editors:vi.fn(),editorAssets:vi.fn(),listBatches:vi.fn(),
  musicPlan:vi.fn(),cast:vi.fn(),source:vi.fn(),track:vi.fn(),projects:vi.fn(),tracks:vi.fn(),memories:vi.fn()
}))
vi.mock('../../paths',()=>({getUserDataPath:()=>mocks.root}))
vi.mock('../../repositories/projectRepository',()=>({projectRepository:{get:mocks.source,list:mocks.projects,remove:mocks.removeProject,create:()=>{mocks.created++;return{id:'isolated-flow'}}}}))
vi.mock('../../repositories/editorRepository',()=>({editorRepository:{listProjects:mocks.editors,listAssets:mocks.editorAssets}}))
vi.mock('../../repositories/musicRepository',()=>({musicRepository:{get:mocks.track,list:mocks.tracks}}))
vi.mock('../../repositories/flowImagesRegistry',()=>({flowImagesRegistry:{registerImage:mocks.register}}))
vi.mock('../../repositories/flowVideoRepository',()=>({flowVideoRepository:{listBatches:mocks.listBatches,getBatch:mocks.getBatch,getScene:mocks.getScene}}))
vi.mock('../flow/video/FlowVideoQueueService',()=>({flowVideoQueueService:{createBatch:mocks.createBatch,addScene:mocks.addScene,startBatch:mocks.startBatch,approveSceneImage:mocks.approve,reconcileSceneImage:mocks.reconcileSceneImage,acknowledgeSceneReconciliation:mocks.acknowledgeSceneReconciliation}}))
vi.mock('../liveDirector/LiveDirectorService',()=>({readArtistCastForChannel:mocks.cast,readNeuralMemoriesForShow:mocks.memories}))
vi.mock('../media/localImageUrl',()=>({toAtlasMediaUrl:(f:string)=>f}))
vi.mock('../editor/editorMedia',()=>({buildWaveform:vi.fn()}))
vi.mock('../audio/audioProbe',()=>({probeAudioDuration:async()=>mocks.duration}))
vi.mock('../flow/FlowMusicPlanService',()=>({getFlowMusicSnapshot:()=>({plan:mocks.musicPlan()}),analyzeFlowMusic:vi.fn()}))
import { readPreviewPlan, applyPreviewBatchMutation, waitForPreviewIdle, openingsFromOtherPreviews,shotsFromOtherPreviews, deletePreview, setPreviewSceneWriter, setPreviewImageReviewer, getPreviewProjectDir, catalogPreview, createPreview,seedMusicCuts, importPreviewReference, patchPreview, generatePreviewImages, syncPreview,startAutomaticPreview,pauseAutomaticPreview,resumeAutomaticPreview,regenerateAutomaticReference,selectAutomaticReferenceVersion,importAutomaticReference,reconcilePreviewFlow,finishAutomaticPreview,resetAutomaticToIdea,updateAutomaticReferencePrompt } from './AtlasPreviewService'
import { writePreviewVoices } from './previewVoiceStore'

let remoteScenes:any[]
beforeEach(()=>{
  vi.resetAllMocks()
  mocks.root=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-preview-test-'))
  mocks.audio=path.join(mocks.root,'original.wav');fs.writeFileSync(mocks.audio,'test audio')
  mocks.created=0
  mocks.duration=10
  remoteScenes=[]
  mocks.source.mockReturnValue({id:'source',workspace:'music',channelId:'channel',channelName:'Artista',name:'Show'})
  mocks.track.mockReturnValue({id:'track',projectId:'source',name:'Música',originalPath:mocks.audio})
  mocks.cast.mockReturnValue(null)
  mocks.memories.mockResolvedValue({block:'',count:0,fixedRules:[]})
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
describe('clipe em dupla',()=>{
 const input={projectId:'source',trackId:'track',mode:'automatic' as const,importLive:false}
 beforeEach(()=>{mocks.cast.mockImplementation(id=>id==='channel'?{stageName:'Daniel',bandMembers:[]}:id==='canal-2'?{stageName:'Livia',bandMembers:[]}:null)})
 it('põe os dois cantores no palco e guarda quem é o segundo',async()=>{
  const p=await createPreview({...input,secondaryChannelId:'canal-2'})
  expect(p.secondaryChannelId).toBe('canal-2')
  expect(p.layouts[0].entities.filter(e=>e.kind==='singer').map(e=>e.name)).toEqual(['Daniel','Livia'])
 })
 it('recusa o mesmo cantor duas vezes e cantor sem cadastro',async()=>{
  await expect(createPreview({...input,secondaryChannelId:'channel'})).rejects.toThrow('Escolha um segundo cantor diferente do primeiro.')
  await expect(createPreview({...input,secondaryChannelId:'sem-cast'})).rejects.toThrow('Cadastre o segundo cantor em Canais antes de criar a dupla.')
  expect(fs.existsSync(path.join(mocks.root,'atlas-preview'))).toBe(false)
 })
 it('solo não ganha campo de dupla',async()=>{
  expect(await createPreview(input)).not.toHaveProperty('secondaryChannelId')
 })
 it('o nome não repete quando projeto e música se chamam igual',async()=>{
  mocks.source.mockReturnValue({id:'source',workspace:'music',channelId:'channel',channelName:'Daniel',name:'Joelhos da Minha Mãe'})
  mocks.track.mockReturnValue({id:'track',projectId:'source',name:'joelhos da minha mãe ',originalPath:mocks.audio})
  expect((await createPreview(input)).name).toBe('Joelhos da Minha Mãe')
 })
})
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
 it('exposes channelId on sources and artist metadata + rendered frame cover on saved previews',async()=>{
  let p=await newScene()
  p=await generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  finish(0);p=syncPreview(p.id)
  mocks.projects.mockReturnValue([
    {id:'source',name:'Show',channelId:'ch-daniel',channelName:'Daniel de Jesus'},
  ])
  mocks.tracks.mockReturnValue([{id:'track',name:'Música',duration:10}])
  const catalog=catalogPreview()
  expect(catalog.sources).toEqual([
    {id:'source',name:'Show',channelId:'ch-daniel',channelName:'Daniel de Jesus',tracks:[{id:'track',name:'Música',duration:10}]},
  ])
  expect(catalog.previews).toHaveLength(1)
  expect(catalog.previews[0]).toMatchObject({
    id:p.id,
    sourceProjectId:'source',
    sourceChannelId:'ch-daniel',
    channelName:'Daniel de Jesus',
    mode:'manual',
    sceneCount:1,
    readySceneCount:1,
    coverUrl:p.scenes[0].images[0].url,
    automationRunning:false,
  })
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
 it('sends automatic B-roll with the set photo only, never the cast silhouettes',async()=>{
  let p=await createPreview({projectId:'source',trackId:'track',mode:'manual',importLive:false})
  const file=path.join(mocks.root,'set.png');fs.writeFileSync(file,'png')
  p=importPreviewReference(p.id,p.revision,file,'stage')
  const layout=p.layouts[0]
  p=await patchPreview(p.id,p.revision,{kind:'addScene',scene:{title:'O lugar do show',track:'broll',start:0,end:3,imagePrompt:'Venue facade.',videoPrompt:'',engine:'flow',layoutId:layout.id,cameraId:layout.cameras[0].id,referenceIds:[p.references[0].id],motion:[],locked:false}})
  const plan=path.join(mocks.root,'atlas-preview',p.id,'plan.json'),raw=JSON.parse(fs.readFileSync(plan,'utf8'))
  ;(raw.project??raw).scenes[0].exactReferences=true;fs.writeFileSync(plan,JSON.stringify(raw))
  await generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  const sent=mocks.addScene.mock.calls.at(-1)![1]
  expect(sent.refOverrides.includeIds).toHaveLength(1)
  expect(sent.imagePrompt).toContain('do not add any singer')
  expect(sent.imagePrompt).not.toContain('Spatial layout reference')
 })
 it('B-roll criado à mão não recebe sozinho a foto do cantor, da banda ou da câmera',async()=>{
  let p=await createPreview({projectId:'source',trackId:'track',mode:'manual',importLive:false})
  for(const [name,role] of [['set','stage'],['face','singer'],['cam','camera']] as const){const file=path.join(mocks.root,name+'.png');fs.writeFileSync(file,'png');p=importPreviewReference(p.id,p.revision,file,role)}
  const [set,face,cam]=p.references,layout=structuredClone(p.layouts.at(-1)!)
  layout.backdropRefId=set.id;layout.entities.find(e=>e.kind==='singer')!.referenceIds=[face.id];layout.cameras[0].photoRefId=cam.id
  p=await patchPreview(p.id,p.revision,{kind:'layout',layout,applyToUnlocked:true})
  p=await patchPreview(p.id,p.revision,{kind:'addScene',scene:{title:'Luzes',track:'broll',start:0,end:3,imagePrompt:'Lights.',videoPrompt:'',engine:'flow',layoutId:p.layoutId,cameraId:layout.cameras[0].id,referenceIds:[],motion:[],locked:false}})
  await generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  const sent=mocks.addScene.mock.calls.at(-1)![1]
  expect(sent.refOverrides.includeIds).toEqual([set.path])
  expect(sent.imagePrompt).toContain('do not add any singer')
 })
 it('projeto auxiliar do Flow apagado: a cena não fica gerando para sempre e o frame pronto ainda pode ser aprovado',async()=>{
  let p=await newScene()
  p=await generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  finish(0);p=syncPreview(p.id)
  p=await generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  remoteScenes=[];p=syncPreview(p.id)
  expect(p.scenes[0].generation?.status).toBe('uncertain')
  mocks.reconcileSceneImage.mockResolvedValue('blocked_transient')
  p=await reconcilePreviewFlow(p.id,p.revision,true)
  expect(p.scenes[0].generation).toBeNull()
  p=await patchPreview(p.id,p.revision,{kind:'approveDisplayed'})
  expect(p.scenes[0].chosenImageId).toBe(p.scenes[0].images[0].id)
  mocks.source.mockImplementation(id=>id==='isolated-flow'?null:{id:'source',workspace:'music',name:'Show'})
  await generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  expect(mocks.created).toBe(2)
 })
 it('does not repeatedly approve already approved frames when coverage is incomplete; repairs short gaps without image generation',async()=>{
  let p=await newScene()
  const a=p.scenes[0]
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:a.id,scene:{...toSceneDraft(a),end:4.998}})
  p=await patchPreview(p.id,p.revision,{kind:'addScene',scene:{...toSceneDraft(a),title:'Segundo corte',start:5,end:10}})
  p=await generatePreviewImages(p.id,p.revision,p.scenes.map(s=>s.id),true,true)
  finish(0);finish(1);p=syncPreview(p.id)
  p=await patchPreview(p.id,p.revision,{kind:'approveDisplayed'})
  const approved=p.scenes.map(s=>s.chosenImageId),revision=p.revision
  expect(approved.every(Boolean)).toBe(true)
  expect(mocks.approve).toHaveBeenCalledTimes(2)
  await expect(patchPreview(p.id,p.revision,{kind:'approve'})).rejects.toThrow(/4.998–5.000 s/)
  for(let i=0;i<4;i++){
    p=await patchPreview(p.id,p.revision,{kind:'approveDisplayed'})
    expect(p.revision).toBe(revision)
  }
  p=await patchPreview(p.id,p.revision,{kind:'repairShortGaps'})
  expect(p.scenes[0].end).toBe(5)
  expect(p.scenes.map(s=>s.chosenImageId)).toEqual(approved)
  expect(p.scenes.map(s=>s.inputRevision)).toEqual([1,1])
  expect(mocks.startBatch).toHaveBeenCalledTimes(1)
  expect(mocks.approve).toHaveBeenCalledTimes(2)
  p=await patchPreview(p.id,p.revision,{kind:'approve'})
  expect(p.approvedRevision).toBe(p.revision)
  await expect(patchPreview(p.id,p.revision,{kind:'repairShortGaps'})).rejects.toThrow(/Não há lacunas/)
 })
 it('a resposta da IA espera o envio de outra cena terminar',async()=>{
  let p=await newScene(),release=()=>{}
  mocks.startBatch.mockImplementationOnce(()=>new Promise<void>(resolve=>{release=()=>resolve()}))
  const sending=generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  await vi.waitFor(()=>expect(mocks.startBatch).toHaveBeenCalled())
  expect(()=>applyPreviewBatchMutation(p.id,syncPreview(p.id).revision,()=>({changed:false,result:null}))).toThrow(/Aguarde/)
  const idle=waitForPreviewIdle(p.id);release();await sending;await idle
  p=applyPreviewBatchMutation(p.id,syncPreview(p.id).revision,w=>{w.scenes[0].title='Mudou';return {changed:true,result:null}}).project
  expect(p.scenes[0].title).toBe('Mudou')
 })
 it('usa uma versão antiga da imagem por escolha da pessoa, sem gerar de novo',async()=>{
  let p=await newScene()
  const id=p.scenes[0].id
  p=await generatePreviewImages(p.id,p.revision,[id],true,true)
  finish(0);p=syncPreview(p.id)
  const old=p.scenes[0].images[0].id
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:id,scene:{...toSceneDraft(p.scenes[0]),imagePrompt:'Outro texto'}})
  p=await generatePreviewImages(p.id,p.revision,[id],true,true)
  finish(1);p=syncPreview(p.id)
  p=await patchPreview(p.id,p.revision,{kind:'selectImage',sceneId:id,imageId:old})
  expect(p.scenes[0]).toMatchObject({chosenImageId:old,imagePrompt:'Outro texto'})
  p=await patchPreview(p.id,p.revision,{kind:'approve'})
  expect(p.approvedRevision).toBe(p.revision)
  expect(syncPreview(p.id).scenes[0].images).toHaveLength(2)
  expect(mocks.startBatch).toHaveBeenCalledTimes(2)
 })
 it('fecha um trecho vazio longo sem gerar imagem e recusa um trecho que não existe',async()=>{
  let p=await newScene()
  const s=p.scenes[0]
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:s.id,scene:{...toSceneDraft(s),end:7}})
  await expect(patchPreview(p.id,p.revision,{kind:'closeGap',start:2,end:4})).rejects.toThrow(/não existe mais/)
  p=await patchPreview(p.id,p.revision,{kind:'closeGap',start:7,end:10})
  expect(p.scenes).toHaveLength(1)
  expect(p.scenes[0]).toMatchObject({start:0,end:10,inputRevision:s.inputRevision})
  expect(mocks.startBatch).not.toHaveBeenCalled()
 })
 it('exclui só a montagem: pasta e projeto Flow interno saem, a música do projeto fica',async()=>{
  let p=await newScene()
  mocks.editors.mockReturnValue([]);mocks.listBatches.mockImplementation(()=>[{scenes:remoteScenes}])
  p=await generatePreviewImages(p.id,p.revision,[p.scenes[0].id],true,true)
  const dir=getPreviewProjectDir(p.id),trash=vi.fn(async(d:string)=>fs.rmSync(d,{recursive:true}))
  await expect(deletePreview(p.id,trash)).rejects.toThrow(/sendo gerados no Flow/)
  finish(0);p=syncPreview(p.id)
  mocks.editors.mockReturnValue([{id:'e',name:'Clipe final'}]);mocks.editorAssets.mockReturnValue([{sourcePath:path.join(dir,'video-production','a.mp4')}])
  await expect(deletePreview(p.id,trash)).rejects.toThrow(/Clipe final/)
  mocks.editorAssets.mockReturnValue([{sourcePath:mocks.audio}])
  await expect(deletePreview(p.id,async()=>{})).rejects.toThrow(/Nada foi excluído/)
  expect(trash).not.toHaveBeenCalled();expect(mocks.removeProject).not.toHaveBeenCalled()
  mocks.source.mockImplementation((id:string)=>({id,workspace:id==='isolated-flow'?'flow':'music'}))
  await deletePreview(p.id,trash)
  expect(trash).toHaveBeenCalledExactlyOnceWith(dir)
  expect(fs.existsSync(dir)).toBe(false)
  expect(mocks.removeProject).toHaveBeenCalledExactlyOnceWith('isolated-flow')
  expect(fs.existsSync(mocks.audio)).toBe(true)
  expect(catalogPreview().previews).toEqual([])
 })
 it('tira o LipSync escondido sem mexer nos frames, nas cenas travadas nem nas que já têm vídeo',async()=>{
  let p=await newScene()
  const base=toSceneDraft(p.scenes[0])
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:p.scenes[0].id,scene:{...base,end:5,motion:[{start:0,end:5,camera:'Dolly',action:'Canta'}]}})
  p=await patchPreview(p.id,p.revision,{kind:'addScene',scene:{...base,start:5,end:10}})
  p=await patchPreview(p.id,p.revision,{kind:'addScene',scene:{...base,track:'audience',engine:'flow',title:'Plateia',start:3.5,end:6.5}})
  const [first,second]=p.scenes
  const state=path.join(getPreviewProjectDir(p.id),'video-production','state.json')
  fs.mkdirSync(path.dirname(state),{recursive:true});fs.writeFileSync(state,JSON.stringify({status:'paused',scenes:[{sceneId:second.id,video:{path:'x'}}]}))
  p=await patchPreview(p.id,p.revision,{kind:'trimHidden'})
  expect(p.scenes[0]).toMatchObject({start:0,inputRevision:first.inputRevision})
  expect(p.scenes[0].end).toBeCloseTo(3.6,6)
  expect(p.scenes[0].motion[0].end).toBeCloseTo(3.6,6)
  expect(p.scenes[1]).toMatchObject({start:5,end:10})
  await expect(patchPreview(p.id,p.revision,{kind:'trimHidden'})).rejects.toThrow(/Não há LipSync escondido/)
 })
 it('forces ComfyUI on manual band scenes and legacy approved band frames',async()=>{
  let p=await newScene()
  const initial=p.scenes[0]
  p=await patchPreview(p.id,p.revision,{kind:'addScene',scene:{...toSceneDraft(initial),track:'band',engine:'flow',title:'Banda'}})
  const id=p.scenes.find(s=>s.track==='band')!.id
  expect(p.scenes.find(s=>s.id===id)?.engine).toBe('comfy')
  p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:id,scene:{...toSceneDraft(p.scenes.find(s=>s.id===id)!),engine:'flow'}})
  expect(p.scenes.find(s=>s.id===id)?.engine).toBe('comfy')
  p=await patchPreview(p.id,p.revision,{kind:'deleteScene',sceneId:initial.id})
  p=await generatePreviewImages(p.id,p.revision,[id],true,true)
  finish(0);p=syncPreview(p.id)
  p=await patchPreview(p.id,p.revision,{kind:'selectImage',sceneId:id,imageId:p.scenes[0].images[0].id})
  p=await patchPreview(p.id,p.revision,{kind:'approve'})
  const original=p.scenes[0],approved=p.approvedRevision
  const plan=path.join(getPreviewProjectDir(p.id),'plan.json')
  fs.writeFileSync(plan,JSON.stringify({...p,scenes:[{...original,engine:'flow'}]}))
  p=syncPreview(p.id)
  expect(p.approvedRevision).toBe(approved)
  expect(p.scenes[0]).toMatchObject({...original,engine:'comfy'})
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

describe('cortes da música na montagem manual',()=>{
 it('leva para a faixa o que foi escolhido no editor de música',async()=>{
   const cut=(n:number,sung:boolean,editorChoice?:string)=>({sceneNumber:n,editStartSec:(n-1)*2,editEndSec:n*2,intervalClass:sung?'lead_vocal':'instrumental',requiresLipSync:sung,editorialLyricExcerpt:'',editorChoice})
   mocks.musicPlan.mockReturnValue({durationSec:10,bpm:90,cuts:[cut(1,false,'banda_instrumental'),cut(2,true,'canto'),cut(3,false,'instrumental'),cut(4,false,'plateia'),cut(5,false)]})
   let p=await createPreview({projectId:'source',trackId:'track',mode:'manual',importLive:false})
   p=await seedMusicCuts(p.id,p.revision,false)
   expect(p.scenes.map(s=>s.track)).toEqual(['band','singer','broll','audience','band'])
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
   expect(p.scenes.filter(s=>s.track==='band').every(s=>s.engine==='comfy')).toBe(true)
   expect(p.scenes.filter(s=>s.track==='audience'||s.track==='broll').every(s=>s.engine==='flow')).toBe(true)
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
   expect(mocks.addScene.mock.calls.every(([,o])=>o.mode==='image_only'&&o.refOverrides.includeIds.length<=5)).toBe(true)
   expect(mocks.approve).not.toHaveBeenCalled()
   p=await patchPreview(p.id,p.revision,{kind:'approveDisplayed'})
   p=await patchPreview(p.id,p.revision,{kind:'approve'})
   expect(p.approvedRevision).toBe(p.revision)
 })
 it('dupla só cria imagens com a lista de quem canta confirmada para o mesmo segundo cantor',async()=>{
   castFixture()
   const p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   const voices={previewId:p.id,secondaryChannelId:'second',source:'antigravity' as const,pitchChecked:true,turns:[{id:'a',start:3,end:6.5,voice:'secondary' as const,spoken:false,text:'',doubt:null}],error:null}
   const message='Confira quem canta cada trecho antes de criar as imagens.'
   for(const status of ['listening','review','failed'] as const){
     writePreviewVoices(getPreviewProjectDir(p.id),{...voices,status})
     await expect(startAutomaticPreview(p.id,p.revision,config,true,true)).rejects.toThrow(message)
   }
   writePreviewVoices(getPreviewProjectDir(p.id),{...voices,secondaryChannelId:'outro',status:'confirmed'})
   await expect(startAutomaticPreview(p.id,p.revision,config,true,true)).rejects.toThrow(message)
   vi.useFakeTimers()
   writePreviewVoices(getPreviewProjectDir(p.id),{...voices,status:'confirmed'})
   await startAutomaticPreview(p.id,p.revision,config,true,true)
   await vi.advanceTimersByTimeAsync(1)
   const scene=syncPreview(p.id).scenes.find(s=>s.track==='singer')!
   expect(scene.voice).toBe('secondary')
   expect(scene.imagePrompt).toContain('Only Segundo sings')
 })
 it('does not start generation without consent, or overwrite existing artistic direction',async()=>{
   castFixture()
   const p=await newScene()
   await expect(startAutomaticPreview(p.id,p.revision,config,false,true)).rejects.toThrow(/Confirme/)
   await expect(startAutomaticPreview(p.id,p.revision,config,true,true)).rejects.toThrow(/direção manual/)
   expect(mocks.startBatch).not.toHaveBeenCalled()
 })
 it('puts both singers on the map as soon as the duo is chosen, and undoes it for solo',async()=>{
   castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   const map=()=>p.layouts.find(l=>l.id===p.layoutId)!
   const before=map().entities
   p=await patchPreview(p.id,p.revision,{kind:'secondSinger',channelId:'second'})
   const singers=map().entities.filter(e=>e.kind==='singer')
   expect(singers.map(e=>[e.name,e.position.x])).toEqual([['Artista',-1],['Segundo',1]])
   expect(map().entities.filter(e=>e.kind==='prop').map(e=>[e.name,e.position.x])).toEqual([['Microfone',-1],['Microfone · Segundo',1]])
   expect(singers[1].referenceIds).toHaveLength(1)
   expect(singers[1].referenceIds).not.toEqual(singers[0].referenceIds)
   const revision=p.revision
   p=await patchPreview(p.id,p.revision,{kind:'secondSinger',channelId:'second'})
   expect(p.revision).toBe(revision)
   p=await patchPreview(p.id,p.revision,{kind:'secondSinger',channelId:null})
   expect(map().entities).toEqual(before)
   p=await patchPreview(p.id,p.revision,{kind:'secondSinger',channelId:'second'})
   p=await startAutomaticPreview(p.id,p.revision,config,true,true)
   expect(map().entities.filter(e=>e.kind==='singer').map(e=>e.name)).toEqual(['Artista','Segundo'])
   expect(map().entities.filter(e=>e.kind==='prop')).toHaveLength(2)
   await expect(patchPreview(p.id,p.revision,{kind:'secondSinger',channelId:null})).rejects.toThrow()
   p=pauseAutomaticPreview(p.id,p.revision)
 })
 it('clipe musical sai sem microfone no mapa e Solo descarta banda, plateia e dupla',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,withBand:false,presentation:'clip',audience:false},true,true)
   expect(p.layouts.at(-1)!.entities.some(e=>/microfone/i.test(e.name))).toBe(false)
   expect(p.automation!.references.map(r=>r.key)).toEqual(['singer','stage'])
   await vi.advanceTimersByTimeAsync(1)
   expect(syncPreview(p.id).scenes.length).toBeGreaterThan(0)
   let s=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   s=await startAutomaticPreview(s.id,s.revision,{...config,presentation:'solo'},true,true)
   expect(s.automation!.config).toMatchObject({formation:'solo',withBand:false,audience:false})
   expect(s.automation!.references.some(r=>['band','audience','singer2'].includes(r.key))).toBe(false)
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
   expect(()=>resumeAutomaticPreview(p.id,p.revision,true,true)).toThrow(/sem confirmação do Flow/)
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
 it('never puts singer singing on instrumental or hallucinated intro cuts and attaches synchronized song captions',async()=>{
   vi.useFakeTimers();castFixture()
   mocks.duration=40
   mocks.musicPlan.mockReturnValue({
     durationSec:40,
     bpm:94,
     captions:[
       {start:9.04,end:10.44,text:'Amém.'},
       {start:31.46,end:39.62,text:'As vezes só encosto a testa no volante desligado'},
     ],
     cuts:[
       {sceneNumber:1,editStartSec:0,editEndSec:7.45,intervalClass:'instrumental',requiresLipSync:false,section:'Intro',editorialLyricExcerpt:''},
       {sceneNumber:2,editStartSec:7.45,editEndSec:14.95,intervalClass:'lead_vocal',requiresLipSync:true,section:'Verso',editorialLyricExcerpt:'Amém.'},
       {sceneNumber:3,editStartSec:14.95,editEndSec:22.45,intervalClass:'instrumental',requiresLipSync:false,section:'Instrumental',editorialLyricExcerpt:''},
       {sceneNumber:4,editStartSec:22.45,editEndSec:31.46,intervalClass:'instrumental',requiresLipSync:false,section:'Instrumental',editorialLyricExcerpt:''},
       {sceneNumber:5,editStartSec:31.46,editEndSec:40,intervalClass:'lead_vocal',requiresLipSync:true,section:'Verso',editorialLyricExcerpt:'As vezes só encosto a testa no volante desligado'},
     ],
   })
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
   await vi.advanceTimersByTimeAsync(1)
   p=syncPreview(p.id)
   // Legenda limpa salva no Preview sem o falso "Amém."
   expect(p.captions).toEqual([{start:31.46,end:39.62,text:'As vezes só encosto a testa no volante desligado'}])
   // Nenhuma cena de cantor cantando (LipSync) antes de 31.46s
   expect(p.scenes.filter(s=>s.track==='singer').every(s=>s.start>=31.45)).toBe(true)
   // Nenhuma cena de B-roll, Banda ou Plateia recebe referência do cantor/palco completo e todas bloqueiam cantor cantando
   for(const nonVocal of p.scenes.filter(s=>s.track!=='singer')){
     expect(nonVocal.imagePrompt).toContain('STRICT NON-VOCAL SHOT')
     const refKeys=p.automation!.sceneReferences[nonVocal.id]??[]
     expect(refKeys).not.toContain('singer')
     expect(refKeys).not.toContain('duo')
     // A exceção é o palco visto de longe, onde o elenco é minúsculo.
     if(!nonVocal.stageLights)expect(refKeys).not.toContain('front')
     expect(refKeys).not.toContain('microphone')
   }
   // Na abertura instrumental (< 31.46s), nenhuma cena de plateia pede pessoas cantando
   for(const aud of p.scenes.filter(s=>s.track==='audience'&&s.end<=31.46)){
     expect(aud.imagePrompt).toContain('NO singing')
   }
 })
 it('se a IA falhar ao escrever as cenas, para antes do Flow e a retomada continua dali',async()=>{
   vi.useFakeTimers();castFixture()
   const writer=vi.fn().mockRejectedValueOnce(new Error('Conecte uma IA')).mockImplementation(async(input:any)=>{
     input.onProgress(input.scenes.length)
     return {scenes:input.scenes,provider:'Codex',written:input.scenes.length,memories:3}
   })
   setPreviewSceneWriter(writer)
   try{
     let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
     p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
     await vi.advanceTimersByTimeAsync(1)
     p=syncPreview(p.id)
     expect(p.automation).toMatchObject({status:'failed',phase:'analyzing',error:'Conecte uma IA'})
     expect(mocks.addScene).not.toHaveBeenCalled()
     p=resumeAutomaticPreview(p.id,p.revision,true,true)
     await vi.advanceTimersByTimeAsync(1)
     p=syncPreview(p.id)
     expect(p.automation?.phase).toBe('references')
     expect(p.automation?.direction).toEqual({total:p.scenes.length,written:p.scenes.length,provider:'Codex',memories:3})
     expect(p.scenes.length).toBeGreaterThan(0)
   }finally{setPreviewSceneWriter(null)}
 })
 describe('conferência automática das imagens',()=>{
   const solo={...config,formation:'solo' as const,secondaryChannelId:null}
   const reviewer={scenes:vi.fn(),references:vi.fn()}
   const flag=(sceneId:string)=>({sceneId,problem:'face' as const,note:'Outra pessoa',fix:{replace:'',with:'Exact same face.'}})
   beforeEach(()=>{reviewer.scenes.mockResolvedValue([]);reviewer.references.mockResolvedValue([]);setPreviewImageReviewer(reviewer)})
   afterEach(()=>setPreviewImageReviewer(null))
   async function start(extra={}){
     vi.useFakeTimers();castFixture()
     const p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
     return startAutomaticPreview(p.id,p.revision,{...solo,...extra},true,true)
   }
   async function run(id:string,until=(p:ReturnType<typeof syncPreview>)=>!['analyzing','references','frames'].includes(p.automation!.status),reply=(n:number)=>finish(n)){
     for(let i=0;i<60&&!until(syncPreview(id));i++){await vi.advanceTimersByTimeAsync(1800);for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')reply(n)}
     return syncPreview(id)
   }
   it('só confere as cenas depois de todas prontas, refaz a reprovada com o texto corrigido e termina sem aprovar nada',async()=>{
     let target=''
     reviewer.scenes.mockImplementationOnce(async(p,scenes)=>{expect(p.scenes.every((s:any)=>s.images.length===1)).toBe(true);target=scenes[0].id;return [flag(target)]})
     const p=await run((await start()).id),s=p.scenes.find(s=>s.id===target)!
     expect(p.automation).toMatchObject({status:'review',imageReview:{used:1}})
     expect(s.images).toHaveLength(2)
     expect(s.imagePrompt.endsWith(' Exact same face.')).toBe(true)
     expect(p.scenes.filter(x=>x.id!==target).every(x=>x.images.length===1&&x.inputRevision===1)).toBe(true)
     expect(reviewer.scenes.mock.calls.at(-1)![1].map((x:any)=>x.id)).toEqual([target])
     expect(p.automation!.imageReview!.scenes[target]).toMatchObject({state:'ok',retries:1})
     expect(p.scenes.every(x=>x.chosenImageId===null)).toBe(true)
     expect(p.approvedRevision).toBeNull()
   })
   it('refaz a referência reprovada e as que dependem dela antes de criar qualquer cena',async()=>{
     reviewer.references.mockImplementationOnce(async p=>{expect(p.scenes.every((s:any)=>!s.generation)).toBe(true);return [flag('singer')]})
     const p=await run((await start()).id),refs=p.automation!.references
     expect(p.automation!.status).toBe('review')
     expect(refs.find(r=>r.key==='singer')).toMatchObject({status:'ready'})
     expect(refs.find(r=>r.key==='singer')!.prompt).toContain('Exact same face.')
     expect(Object.fromEntries(refs.map(r=>[r.key,r.historyReferenceIds!.length]))).toMatchObject({singer:2,front:2,rear:2,band:1,stage:1})
     expect(p.scenes.every(s=>s.images.length===1)).toBe(true)
   })
   it('referência que não acerta em 2 novas tentativas pausa antes das cenas; Continuar aceita e segue',async()=>{
     reviewer.references.mockImplementation(async(_p,jobs)=>jobs.some((j:any)=>j.key==='band')?[flag('band')]:[])
     let p=await run((await start()).id)
     expect(p.automation).toMatchObject({status:'paused',phase:'references',imageReview:{references:{band:{state:'person',retries:2,notes:['Outra pessoa']}}}})
     expect(p.scenes.every(s=>!s.generation&&!s.images.length)).toBe(true)
     const sent=remoteScenes.length
     p=await run(resumeAutomaticPreview(p.id,p.revision,true,true).id)
     expect(p.automation!.status).toBe('review')
     expect(remoteScenes.length-sent).toBe(p.scenes.length)
   })
   it('IA fora do ar não trava: depois de 2 falhas a produção segue e guarda o motivo',async()=>{
     reviewer.references.mockRejectedValue(new Error('Sem IA'));reviewer.scenes.mockRejectedValue(new Error('Sem IA'))
     const p=await run((await start()).id)
     expect(p.automation).toMatchObject({status:'review',imageReview:{used:0,skipped:{references:'Sem IA',scenes:'Sem IA'}}})
     expect([reviewer.references.mock.calls.length,reviewer.scenes.mock.calls.length]).toEqual([2,2])
   })
   it('nova imagem recusada pelo Flow mantém a anterior e não para a produção',async()=>{
     let target=''
     reviewer.scenes.mockImplementationOnce(async(_p,scenes)=>{target=scenes[0].id;return [flag(target)]})
     const {id}=await start()
     const p=await run(id,undefined,n=>{if(target){remoteScenes[n].status='failed';remoteScenes[n].jobs=[{step:'image',status:'failed'}]}else finish(n)}),s=p.scenes.find(s=>s.id===target)!
     expect(p.automation).toMatchObject({status:'review',imageReview:{used:2,scenes:{[target]:{state:'person'}}}})
     expect(s.images).toHaveLength(1)
     expect(s.images[0].inputRevision).toBe(s.inputRevision)
     expect(s.imagePrompt).not.toContain('Exact same face.')
   })
   it('pausar durante a conferência guarda o resultado e só refaz depois de Continuar',async()=>{
     let answer:(f:unknown[])=>void=()=>{},asked:any[]=[]
     reviewer.scenes.mockImplementationOnce((_p,scenes)=>new Promise(resolve=>{asked=scenes;answer=resolve}))
     let p=await run((await start()).id,()=>asked.length>0)
     expect(p.automation!.imageReview!.checking).toMatchObject({kind:'scenes'})
     pauseAutomaticPreview(p.id,p.revision)
     const sent=remoteScenes.length
     answer([flag(asked[0].id)]);await vi.advanceTimersByTimeAsync(5400)
     p=syncPreview(p.id)
     expect(p.automation).toMatchObject({status:'paused',imageReview:{used:0,scenes:{[asked[0].id]:{state:'redo'}}}})
     expect(remoteScenes).toHaveLength(sent)
     p=await run(resumeAutomaticPreview(p.id,p.revision,true,true).id)
     expect(p.automation).toMatchObject({status:'review',imageReview:{used:1}})
   })
   it('desligada na ideia, a IA não é chamada',async()=>{
     const p=await run((await start({autoReview:false})).id)
     expect(p.automation!.status).toBe('review')
     expect(p.automation!.imageReview).toBeUndefined()
     expect(reviewer.references).not.toHaveBeenCalled()
     expect(reviewer.scenes).not.toHaveBeenCalled()
   })
 })
 describe('imagens do visual enquanto a IA escreve as cenas',()=>{
   const solo={...config,formation:'solo' as const,secondaryChannelId:null}
   const written=(input:any)=>({scenes:input.scenes,provider:'Codex',written:input.scenes.length,memories:0})
   afterEach(()=>setPreviewSceneWriter(null))
   /** Escritor que só termina quando o teste manda, como a IA real que leva minutos. */
   async function startWriting(){
     vi.useFakeTimers();castFixture()
     const calls:{finish:()=>void;fail:(e:Error)=>void}[]=[]
     setPreviewSceneWriter((input:any)=>new Promise((resolve,reject)=>{input.onStart();calls.push({finish:()=>resolve(written(input)),fail:reject})}))
     let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
     p=await startAutomaticPreview(p.id,p.revision,solo,true,true)
     await vi.advanceTimersByTimeAsync(1)
     return {id:p.id,calls}
   }
   const finishQueued=()=>remoteScenes.forEach((s,i)=>{if(s.status==='queued')finish(i)})
   it('cria as imagens em ondas sem esperar o texto e não repete nenhuma depois',async()=>{
     const {id,calls}=await startWriting()
     expect(remoteScenes).toHaveLength(3)
     expect(readPreviewPlan(id).automation).toMatchObject({phase:'analyzing',direction:{writing:true}})
     finishQueued();await vi.advanceTimersByTimeAsync(1800)
     expect(readPreviewPlan(id).automation!.references.filter(r=>r.status==='ready')).toHaveLength(3)
     expect(remoteScenes.length).toBeGreaterThan(3)
     calls[0].finish();await vi.advanceTimersByTimeAsync(1)
     expect(readPreviewPlan(id).automation?.phase).toBe('references')
     expect(readPreviewPlan(id).scenes.length).toBeGreaterThan(0)
     for(let i=0;i<12&&readPreviewPlan(id).automation?.phase!=='frames';i++){finishQueued();await vi.advanceTimersByTimeAsync(1800)}
     const a=readPreviewPlan(id).automation!
     expect(a.phase).toBe('frames')
     expect(new Set(a.references.map(r=>r.flowSceneId)).size).toBe(a.references.length)
     expect(remoteScenes.filter(s=>!readPreviewPlan(id).scenes.some(x=>x.generation?.flowSceneId===s.id))).toHaveLength(a.references.length)
   })
   it('pausar durante a escrita impede a próxima onda',async()=>{
     const {id,calls}=await startWriting()
     pauseAutomaticPreview(id,readPreviewPlan(id).revision)
     finishQueued();await vi.advanceTimersByTimeAsync(5400)
     expect(remoteScenes).toHaveLength(3)
     calls[0].finish();await vi.advanceTimersByTimeAsync(1)
     expect(readPreviewPlan(id).automation).toMatchObject({status:'paused',phase:'references'})
   })
   it('se a escrita falhar no meio, a retomada aproveita as imagens já pedidas',async()=>{
     const {id,calls}=await startWriting()
     calls[0].fail(new Error('A IA caiu'));await vi.advanceTimersByTimeAsync(1)
     expect(readPreviewPlan(id).automation).toMatchObject({status:'failed',phase:'analyzing',error:'A IA caiu'})
     finishQueued()
     const p=syncPreview(id)
     expect(p.automation!.references.filter(r=>r.status==='ready')).toHaveLength(3)
     resumeAutomaticPreview(id,p.revision,true,true);await vi.advanceTimersByTimeAsync(1)
     const sent=readPreviewPlan(id).automation!.references.filter(r=>r.flowSceneId)
     expect(remoteScenes).toHaveLength(sent.length)
     expect(calls).toHaveLength(2)
     calls[1].finish();await vi.advanceTimersByTimeAsync(1)
     expect(readPreviewPlan(id).automation?.phase).toBe('references')
   })
   it('imagem que falha é reenviada sozinha depois da espera, sem parar o visual nem perder o texto',async()=>{
     const {id,calls}=await startWriting()
     remoteScenes[0].status='failed';remoteScenes[0].jobs=[{step:'image',status:'failed'}]
     remoteScenes[0].errorMessage='O Google Flow recusou o pedido por atividade incomum (rate_limited).'
     finishQueued();await vi.advanceTimersByTimeAsync(5400)
     const sentBefore=remoteScenes.length
     calls[0].finish();await vi.advanceTimersByTimeAsync(1)
     let p=readPreviewPlan(id)
     expect(p.scenes.length).toBeGreaterThan(0)
     expect(p.automation?.status).toBe('references')
     const job=p.automation!.references.find(j=>j.key==='singer')!
     expect(job).toMatchObject({key:'singer',status:'waiting',failedAttempts:1})
     expect(job.retryAt).toBeGreaterThan(Date.now())
     for(let i=0;i<24&&!readPreviewPlan(id).automation!.references.find(j=>j.key==='singer')!.flowSceneId;i++){
       finishQueued()
       await vi.advanceTimersByTimeAsync(1800)
     }
     expect(remoteScenes.length).toBeGreaterThan(sentBefore)
     const resent=mocks.addScene.mock.calls.slice(-(remoteScenes.length-sentBefore))
     expect(resent.some(([,o])=>String(o.imagePrompt).includes('CHARACTER SHEET'))).toBe(true)
     p=readPreviewPlan(id)
     expect(p.automation!.references.find(j=>j.key==='singer')!.status).toBe('queued')
   })
   it('referência que falha em todas as novas tentativas para com o motivo real e o Continuar recomeça',async()=>{
     vi.useFakeTimers();castFixture()
     let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
     p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
     await vi.advanceTimersByTimeAsync(1)
     const failQueued=()=>remoteScenes.forEach(s=>{
       if(s.status!=='queued')return
       s.status='failed';s.jobs=[{step:'image',status:'failed'}];s.errorMessage='rate_limited: atividade incomum no Google Flow.'
     })
     for(let i=0;i<400&&p.automation?.status!=='failed';i++){await vi.advanceTimersByTimeAsync(1800);p=syncPreview(p.id);failQueued()}
     expect(p.automation?.status).toBe('failed')
     const singer=p.automation!.references.find(r=>r.key==='singer')!
     expect(p.automation?.error).toContain(singer.title)
     expect(p.automation?.error).toContain('rate_limited')
     // A primeira onda foi tentada de novo 3 vezes além do envio inicial.
     expect(mocks.addScene.mock.calls.filter(([,o])=>String(o.imagePrompt).includes('CHARACTER SHEET'))).toHaveLength(4)
     p=resumeAutomaticPreview(p.id,p.revision,true,true)
     expect(p.automation!.references.filter(r=>r.failedAttempts!==undefined||r.retryAt!==undefined)).toHaveLength(0)
   })
   it('falha limpa síncrona no envio da onda entra no retry automático sem derrubar o visual',async()=>{
     vi.useFakeTimers();castFixture()
     mocks.startBatch.mockImplementationOnce(async(_id,opts)=>{
       for(const s of remoteScenes){if(opts?.onlySceneIds?.includes(s.id)){s.status='failed';s.jobs=[]}}
       throw new Error('rate_limited ao enviar lote')
     })
     let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
     p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
     await vi.advanceTimersByTimeAsync(1801)
     p=syncPreview(p.id)
     expect(p.automation?.status).toBe('references')
     expect(p.automation!.references.filter(r=>r.failedAttempts===1)).toHaveLength(3)
     const callsBefore=mocks.startBatch.mock.calls.length
     await vi.advanceTimersByTimeAsync(32_000)
     expect(mocks.startBatch.mock.calls.length).toBeGreaterThan(callsBefore)
   })
 })
 it('places cutaway scenes straddling the seam between consecutive LipSync scenes instead of mid-clip',async()=>{
   vi.useFakeTimers();castFixture()
   mocks.duration=34
   mocks.musicPlan.mockReturnValue({
     durationSec:34,
     bpm:92,
     captions:[
       {start:6,end:12.5,text:'Eu não tenho voz de anjo nem discurso decorado'},
       {start:13,end:19.5,text:'As vezes só encosto a testa no volante desligado'},
       {start:20,end:26.5,text:'Já tentei parecer forte pra ninguém notar o peso'},
       {start:27,end:33.5,text:'Não precisa palavra bonita pra Deus me escutar'},
     ],
     cuts:[
       {sceneNumber:1,editStartSec:0,editEndSec:6,intervalClass:'instrumental',requiresLipSync:false,section:'Intro',editorialLyricExcerpt:''},
       {sceneNumber:2,editStartSec:6,editEndSec:13,intervalClass:'lead_vocal',requiresLipSync:true,section:'Verso',editorialLyricExcerpt:'Eu não tenho voz de anjo nem discurso decorado'},
       {sceneNumber:3,editStartSec:13,editEndSec:20,intervalClass:'lead_vocal',requiresLipSync:true,section:'Verso',editorialLyricExcerpt:'As vezes só encosto a testa no volante desligado'},
       {sceneNumber:4,editStartSec:20,editEndSec:27,intervalClass:'lead_vocal',requiresLipSync:true,section:'Pré-refrão',editorialLyricExcerpt:'Já tentei parecer forte pra ninguém notar o peso'},
       {sceneNumber:5,editStartSec:27,editEndSec:34,intervalClass:'lead_vocal',requiresLipSync:true,section:'Refrão',editorialLyricExcerpt:'Não precisa palavra bonita pra Deus me escutar'},
     ],
   })
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
   await vi.advanceTimersByTimeAsync(1)
   p=syncPreview(p.id)
   const singerScenes=p.scenes.filter(s=>s.track==='singer').sort((a,b)=>a.start-b.start)
   // O cantor só ocupa o que aparece: a sobra de 0,1 s de cada lado fica por baixo da cobertura.
   const coverScenes=p.scenes.filter(s=>s.track!=='singer'&&s.start>=6).sort((a,b)=>a.start-b.start)
   expect(singerScenes).toHaveLength(4)
   singerScenes.forEach((s,i)=>{
     expect(s.start).toBeCloseTo(i?coverScenes[i-1].end-.1:6,3)
     expect(s.end).toBeCloseTo(i<3?coverScenes[i].start+.1:34,3)
   })
   // Cada troca LipSync→LipSync (13s, 20s, 27s) recebe uma cena de cobertura cruzando a emenda!
   const overlays=p.scenes.filter(s=>s.track!=='singer'&&s.start>=6)
   expect(overlays).toHaveLength(3)
   for(const seam of [13,20,27]){
     const bridge=overlays.find(o=>o.start<seam-.25&&o.end>seam+.25)
     expect(bridge).toBeDefined()
   }
   // Nenhuma cena de cobertura fica presa apenas no meio de um único clipe de LipSync
   for(const ov of overlays){
     const crossesSomeSeam=[13,20,27].some(seam=>ov.start<seam&&ov.end>seam)
     expect(crossesSomeSeam).toBe(true)
   }
 })
 it('com a criação automática aberta, a IA muda cenas; cena refeita ou nova só gera com o clique do usuário',async()=>{
   vi.useFakeTimers();castFixture()
   const edit=(id:string,change:(p:ReturnType<typeof syncPreview>)=>void)=>applyPreviewBatchMutation(id,syncPreview(id).revision,w=>{change(w);return{changed:true,result:null}})
   const finishAll=()=>{for(let i=0;i<remoteScenes.length;i++)if(remoteScenes[i].status==='queued')finish(i)}
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,config,true,true)
   await vi.advanceTimersByTimeAsync(1801)
   expect(()=>edit(p.id,()=>{})).toThrow(/preparando o visual/)
   for(let i=0;i<24&&!syncPreview(p.id).scenes.some(s=>s.images.length);i++){await vi.advanceTimersByTimeAsync(1800);finishAll()}
   p=syncPreview(p.id)
   expect(p.automation?.status).toBe('frames')
   const planned=p.scenes.length,redo=p.scenes.find(s=>s.images.length)!.id,waiting=p.scenes.find(s=>!s.images.length&&!s.generation)!.id
   edit(p.id,w=>{
     const a=w.scenes.find(s=>s.id===redo)!;a.imagePrompt='luzes apagadas que acendem aos poucos';a.inputRevision++
     const b=w.scenes.find(s=>s.id===waiting)!;b.imagePrompt='texto novo da cena que faltava';b.inputRevision++
     w.scenes.push({...structuredClone(b),id:'nova',title:'Nova'})
   })
   for(let i=0;i<40&&p.automation?.status!=='review';i++){await vi.advanceTimersByTimeAsync(1800);finishAll();p=syncPreview(p.id)}
   expect(p.automation?.status).toBe('review')
   expect(remoteScenes).toHaveLength(p.automation!.references.length+planned)
   expect(mocks.addScene.mock.calls.filter(([,o])=>String(o.imagePrompt).startsWith('texto novo da cena que faltava'))).toHaveLength(1)
   expect(p.scenes.find(s=>s.id===redo)!.images).toHaveLength(1)
   expect(p.scenes.find(s=>s.id==='nova')!.images).toHaveLength(0)
 })
 it('o usuário gera a cena refeita sem parar a criação automática',async()=>{
   vi.useFakeTimers();castFixture()
   const finishAll=()=>{for(let i=0;i<remoteScenes.length;i++)if(remoteScenes[i].status==='queued')finish(i)}
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,config,true,true)
   for(let i=0;i<24&&!syncPreview(p.id).scenes.some(s=>s.images.length);i++){await vi.advanceTimersByTimeAsync(1800);finishAll()}
   p=syncPreview(p.id)
   const redo=p.scenes.find(s=>s.images.length)!.id
   p=applyPreviewBatchMutation(p.id,p.revision,w=>{const a=w.scenes.find(s=>s.id===redo)!;a.imagePrompt='luzes apagadas';a.inputRevision++;return{changed:true,result:null}}).project
   await expect(generatePreviewImages(p.id,p.revision,[redo],false,true)).rejects.toThrow(/Confirme/)
   // O envio do usuário demora e o ciclo automático passa no meio: ele espera, sem marcar falha.
   let release=()=>{};mocks.startBatch.mockImplementationOnce((_id,opts)=>new Promise<void>(r=>{release=()=>{for(const s of remoteScenes.filter(s=>opts.onlySceneIds.includes(s.id)))s.status='queued';r()}}))
   const sending=generatePreviewImages(p.id,p.revision,[redo],true,true)
   await vi.advanceTimersByTimeAsync(4000)
   release();await sending
   for(let i=0;i<40&&p.automation?.status!=='review';i++){await vi.advanceTimersByTimeAsync(1800);finishAll();p=syncPreview(p.id)}
   expect(p.automation?.status).toBe('review')
   expect(p.scenes.find(s=>s.id===redo)!.images).toHaveLength(2)
   expect(p.scenes.every(s=>s.id===redo||s.images.length===1)).toBe(true)
 })
 it('starts automatic production cleanly with long band instrument descriptions and legacy overlong saved entities',async()=>{
   vi.useFakeTimers()
   const primary=path.join(mocks.root,'primary.png'),band=path.join(mocks.root,'band.png')
   for(const f of [primary,band])fs.writeFileSync(f,'fixture')
   const longInstrument1='Guitarra elétrica Telecaster sunburst com escudo creme, pedaleira completa e amplificador valvulado vintage ao fundo'
   const longInstrument2='Teclado workstation 88 teclas com sintetizador superior em estante dupla preta, pedal triplo, banco acolchoado e iluminação lateral quente '.repeat(3)
   mocks.cast.mockReturnValue({
     channelId:'channel',
     stageName:'Artista Principal',
     characterSheetPath:primary,
     bandSheetPath:band,
     bandMembers:[
       {name:'Baterista',instrument:'Bateria acústica'},
       {name:'Baixista',instrument:'Baixo elétrico 5 cordas'},
       {name:'Violonista',instrument:'Violão folk sunburst'},
       {name:'Guitarrista',instrument:longInstrument1},
       {name:'Tecladista',instrument:longInstrument2},
     ],
     musicalStyleNotes:'Acústico',
   })
   mocks.musicPlan.mockReturnValue({durationSec:10,bpm:90,cuts:[
     {sceneNumber:1,editStartSec:0,editEndSec:3,intervalClass:'instrumental',requiresLipSync:false,section:'Intro',editorialLyricExcerpt:''},
     {sceneNumber:2,editStartSec:3,editEndSec:10,intervalClass:'lead_vocal',requiresLipSync:true,section:'Verso',editorialLyricExcerpt:'Louvor'},
   ]})
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   // Simula um plan.json legado salvo antes da correção com nomes acima de 100 e acima de STAGE_NAME_MAX_LENGTH caracteres.
   const planPath=path.join(mocks.root,'atlas-preview',p.id,'plan.json')
   const legacy=JSON.parse(fs.readFileSync(planPath,'utf8'))
   legacy.layouts[0].entities[4].name='Guitarrista · '+longInstrument1
   legacy.layouts[0].entities[5].name='Tecladista · '+longInstrument2
   fs.writeFileSync(planPath,JSON.stringify(legacy,null,2))

   let synced=syncPreview(p.id)
   expect(synced.layouts[0].entities[4].name).toBe('Guitarrista · '+longInstrument1)
   expect(synced.layouts[0].entities[5].name.length).toBeLessThanOrEqual(STAGE_NAME_MAX_LENGTH)
   expect(()=>StageLayoutSchema.parse(synced.layouts[0])).not.toThrow()

   const movedLayout=structuredClone(synced.layouts[0])
   movedLayout.cameras[0].position.x=0.5
   synced=await patchPreview(synced.id,synced.revision,{kind:'layout',layout:movedLayout,applyToUnlocked:true})
   expect(synced.layouts.at(-1)!.cameras[0].position.x).toBe(0.5)

   p=await startAutomaticPreview(synced.id,synced.revision,{formation:'solo',secondaryChannelId:null,withBand:true,presentation:'acoustic',audience:false,brief:'',engine:'flow'},true,true)
   expect(p.automation?.status).toBe('analyzing')
   const latestLayout=p.layouts.at(-1)!
   expect(()=>StageLayoutSchema.parse(latestLayout)).not.toThrow()
   expect(latestLayout.cameras.every(c=>c.name.length<=STAGE_NAME_MAX_LENGTH)).toBe(true)
   await vi.advanceTimersByTimeAsync(1)
   p=syncPreview(p.id)
   expect(p.automation?.status).toBe('references')
 })
 it('regenerates a reference with adjustment, cascades to dependents (preserving in-flight jobs), pauses for review, and allows version rollback',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   // Avança até que todas as referências estejam prontas EXCETO a última onda (rear/left/right) com 'right' ainda em andamento.
   for(let step=0;step<8;step++){
     await vi.advanceTimersByTimeAsync(1800)
     p=syncPreview(p.id)
     const rightJob=p.automation!.references.find(r=>r.key==='right')!
     if(rightJob.status==='queued'||rightJob.status==='running'){
       // Finaliza rear e left, deixando right ainda em voo
       for(let idx=0;idx<remoteScenes.length;idx++){
         if(remoteScenes[idx].id!==rightJob.flowSceneId&&remoteScenes[idx].status==='queued')finish(idx)
       }
       p=syncPreview(p.id)
       break
     }
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
   }
   const bandBefore=p.automation!.references.find(r=>r.key==='band')!
   const rightBefore=p.automation!.references.find(r=>r.key==='right')!
   expect(bandBefore.status).toBe('ready')
   expect(rightBefore.status).toBe('queued')
   const v1BandId=bandBefore.referenceId!

   await expect(regenerateAutomaticReference(p.id,p.revision,{key:'band',includeDependents:true,confirmedPaidRun:false,uploadConsent:true})).rejects.toThrow(/Confirme/)

   p=await regenerateAutomaticReference(p.id,p.revision,{
     key:'band',
     adjustment:'camisas pretas sem chapéu',
     includeDependents:true,
     confirmedPaidRun:true,
     uploadConsent:true,
   })
   const bandReset=p.automation!.references.find(r=>r.key==='band')!
   const frontReset=p.automation!.references.find(r=>r.key==='front')!
   const rightReset=p.automation!.references.find(r=>r.key==='right')!
   expect(bandReset.status).toBe('waiting')
   expect(bandReset.historyReferenceIds).toContain(v1BandId)
   expect(bandReset.prompt).toContain('Director revision note: camisas pretas sem chapéu')
   expect(frontReset.status).toBe('waiting')
   // Job já em voo no Flow NÃO é descartado; aguarda conclusão para salvar no histórico e regenerar
   expect(rightReset.flowSceneId).toBe(rightBefore.flowSceneId)
   expect(rightReset.pendingRegenerate).toBe(true)

   for(let i=0;i<24&&p.automation?.status==='references';i++){
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
     await vi.advanceTimersByTimeAsync(1800)
     p=syncPreview(p.id)
   }
   // Ao concluir a regeneração das referências, pausa antes de iniciar os frames para revisão humana
   expect(p.automation?.status).toBe('paused')
   expect(p.automation?.phase).toBe('frames')
   expect(p.scenes.every(s=>s.images.length===0)).toBe(true)
   const bandAfter=p.automation!.references.find(r=>r.key==='band')!
   expect(bandAfter.status).toBe('ready')
   expect(bandAfter.referenceId).not.toBe(v1BandId)
   expect(bandAfter.historyReferenceIds).toEqual([v1BandId,bandAfter.referenceId])

   // Usuário pode restaurar a v1 instantaneamente sem disparar o Flow
   const callsBeforeRollback=mocks.startBatch.mock.calls.length
   p=selectAutomaticReferenceVersion(p.id,p.revision,'band',v1BandId)
   expect(p.automation!.references.find(r=>r.key==='band')!.referenceId).toBe(v1BandId)
   expect(mocks.startBatch.mock.calls.length).toBe(callsBeforeRollback)
 })
 it('o carro da história ganha imagem própria e só as cenas em que ele aparece a recebem',async()=>{
   vi.useFakeTimers();castFixture()
   const concept={title:'t',story:'s',mood:'',wardrobeSinger:'w',wardrobeSecond:'',wardrobeBand:'',scenery:'trapiche',props:'',lighting:'',palette:'',camera:'',audience:'',moments:[{start:0,end:4,title:'Garagem',idea:'ele liga o carro'}],objects:[{name:'Carro antigo',english:'vintage car',look:'sedã bege fosco'}]}
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,withBand:false,presentation:'clip',audience:false,concept},true,true)
   for(let i=0;i<60&&p.automation?.status!=='review';i++){await vi.advanceTimersByTimeAsync(1800);for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n);p=syncPreview(p.id)}
   expect(p.automation!.status).toBe('review')
   const job=p.automation!.references.find(r=>r.key==='object-1')!,file=p.references.find(r=>r.id===job.referenceId)!.path
   const sent=(s:(typeof p.scenes)[number])=>mocks.addScene.mock.calls.map(c=>c[1]).find(o=>o.imagePrompt.startsWith(s.imagePrompt))!
   const early=p.scenes.filter(s=>(s.start+s.end)/2<4),late=p.scenes.filter(s=>(s.start+s.end)/2>=4)
   expect(early.length).toBeGreaterThan(0);expect(late.length).toBeGreaterThan(0)
   for(const s of early){expect(sent(s).refOverrides.includeIds).toContain(file);expect(sent(s).imagePrompt).toContain('OBJECT LOCK: the attached object reference sheet shows "Carro antigo"')}
   for(const s of late){expect(sent(s).refOverrides.includeIds).not.toContain(file);expect(sent(s).imagePrompt).not.toContain('OBJECT LOCK')}
 })
 it('no formato livre cada lugar ganha imagem própria e a cena recebe a do lugar dela',async()=>{
   vi.useFakeTimers();castFixture()
   const concept={title:'t',story:'s',mood:'',wardrobeSinger:'w',wardrobeSecond:'',wardrobeBand:'b',scenery:'resumo',props:'',lighting:'',palette:'',camera:'',audience:'',moments:[],format:'Vigília',places:[{name:'Penhasco',look:'falésia ao amanhecer'},{name:'Vila da plateia',look:'ruas de pedra'}]}
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,presentation:'free',audience:false,concept},true,true)
   expect(p.automation!.references.filter(r=>r.role==='stage').map(r=>[r.key,r.title])).toEqual([['stage','Lugar · Penhasco'],['place-2','Lugar · Vila da plateia']])
   expect(p.automation!.references.some(r=>r.role==='camera'||r.key==='microphone')).toBe(false)
   expect(p.automation!.references.find(r=>r.key==='place-2')!.prompt).not.toContain('falésia')
   for(let i=0;i<60&&p.automation?.status!=='review';i++){await vi.advanceTimersByTimeAsync(1800);for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n);p=syncPreview(p.id)}
   expect(p.automation!.status).toBe('review')
   const place=p.references.find(r=>r.id===p.automation!.references.find(j=>j.key==='stage')!.referenceId)!.path
   for(const s of p.scenes){
     const o=mocks.addScene.mock.calls.map(c=>c[1]).find(o=>o.imagePrompt.startsWith(s.imagePrompt))!
     expect(o.refOverrides.includeIds).toContain(place)
     expect(o.imagePrompt).toContain('PLACE LOCK')
     expect(o.imagePrompt).not.toMatch(/LOCATION LOCK|STORY LOCATION|Spatial layout reference|B-ROLL LOCK/)
   }
 })
 it('cenas da banda e do cantor ficam no lugar da foto de cenário e em cima do palco',async()=>{
   vi.useFakeTimers();castFixture()
   const rule='proibido criar cantor fora do palco'
   mocks.memories.mockResolvedValue({block:'- '+rule,count:1,fixedRules:[rule]})
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
   for(let i=0;i<40&&p.automation?.status!=='review';i++){await vi.advanceTimersByTimeAsync(1800);for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n);p=syncPreview(p.id)}
   const path_=(key:string)=>p.references.find(r=>r.id===p.automation!.references.find(j=>j.key===key)!.referenceId)!.path
   const sent=(track:string)=>{const texts=p.scenes.filter(s=>s.track===track).map(s=>s.imagePrompt);return mocks.addScene.mock.calls.map(c=>c[1]).filter(o=>texts.some(t=>o.imagePrompt.startsWith(t)))}
   for(const track of ['band','singer']){
     expect(sent(track).length).toBeGreaterThan(0)
     for(const o of sent(track)){
       expect(o.imagePrompt).toContain('LOCATION LOCK')
       expect(o.imagePrompt).toContain('ignore the place, landscape')
       expect(o.imagePrompt).toMatch(/stand ON the stage floor|still ON the stage floor/)
       // De perto, o público fica atrás da câmera: pedir plateia no quadro punha cabeças entre o cantor e a banda. Só as câmeras de show a mostram.
       const seesCrowd=['crowd','edge','turned'].includes(p.scenes.find(s=>o.imagePrompt.startsWith(s.imagePrompt))!.angle!)
       expect(o.imagePrompt.includes('the camera is up on the stage')).toBe(!seesCrowd)
       expect(o.imagePrompt.includes('FULL HOUSE')).toBe(seesCrowd)
       expect(o.imagePrompt).toContain(rule)
       expect(o.refOverrides.includeIds.length).toBeLessThanOrEqual(5)
     }
   }
   // Câmera virada para o palco: a foto da plateia fazia o público aparecer atrás do músico.
   for(const o of sent('band')){
     expect(o.refOverrides.includeIds).toEqual(expect.arrayContaining([path_('band'),path_('stage')]))
     expect(o.refOverrides.includeIds).not.toContain(path_('audience'))
     expect(o.imagePrompt).toContain('never any crowd, seats or balcony behind them')
   }
   // Sem a foto da banda o gerador inventava músicos atrás do cantor.
   for(const o of sent('singer')){
     expect(o.refOverrides.includeIds).toContain(path_('band'))
     // O guia, a foto de apoio e o texto olham do mesmo lado; antes toda cena ia com a foto frontal.
     const scene=p.scenes.find(s=>o.imagePrompt.startsWith(s.imagePrompt))!,angle=SHOT_ANGLES[scene.angle!]
     expect(['front','left','right','rear'].filter(k=>o.refOverrides.includeIds.includes(path_(k)))).toEqual([angle.photo])
     expect(o.imagePrompt).toContain('CAMERA OPERATOR: '+angle.shot)
     expect(o.imagePrompt.includes('Camera '+angle.label)).toBe(scene.angle!=='edge')
     expect(o.imagePrompt).toContain('BAND LOCK')
     expect(o.imagePrompt).toContain('Baterista')
   }
   expect(sent('audience').length).toBeGreaterThan(0)
   for(const o of sent('audience')){
     expect(o.refOverrides.includeIds).toEqual([path_('audience')])
     expect(o.imagePrompt).toContain('CROWD SHOT')
     expect(o.imagePrompt).not.toContain('Spatial layout reference')
   }
   const other=await createPreview({projectId:'source',trackId:'track',mode:'manual',importLive:false})
   expect(shotsFromOtherPreviews(other.id).map(s=>s.title)).toContain(p.scenes.find(s=>s.track==='audience')!.title)
   expect(shotsFromOtherPreviews(p.id)).toEqual([])
   expect(openingsFromOtherPreviews(other.id).map(s=>s.title)).toEqual([p.scenes.find(s=>s.start<.05)!.title])
   expect(openingsFromOtherPreviews(p.id)).toEqual([])
   // A regra vale também para as fotos de palco, que são o modelo de todas as cenas.
   const reference=(key:string)=>mocks.addScene.mock.calls.map(c=>c[1].imagePrompt as string).find(t=>t.startsWith(p.automation!.references.find(r=>r.key===key)!.prompt))!
   for(const key of ['front','rear','left','right'])expect(reference(key)).toContain(rule)
   for(const key of ['stage','singer'])expect(reference(key)).not.toContain(rule)
   expect(sent('broll').length).toBeGreaterThan(0)
   for(const o of sent('broll')){expect(o.imagePrompt).not.toContain(rule);expect(o.imagePrompt).not.toContain('stand ON the stage floor');expect(o.imagePrompt).toContain('B-ROLL LOCK')}
   for(const track of ['band','singer','audience','broll'])for(const o of sent(track))expect(o.imagePrompt).toContain('REALISM: this is a real photograph')
   for(const track of ['band','singer','audience'])for(const o of sent(track))expect(o.imagePrompt).not.toContain('B-ROLL LOCK')
   expect(p.automation!.references.find(r=>r.key==='band')!.prompt).toContain('Remove any place shown in the attached sheet')
 })
 it('cena do cantor que perdeu fotos na conversa ainda leva a banda e o palco',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
   for(let i=0;i<40&&p.automation?.status!=='review';i++){await vi.advanceTimersByTimeAsync(1800);for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n);p=syncPreview(p.id)}
   const ref=(key:string)=>p.automation!.references.find(r=>r.key===key)!.referenceId!
   const file=(key:string)=>p.references.find(r=>r.id===ref(key))!.path
   const target=p.scenes.find(s=>s.track==='singer')!
   p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:target.id,scene:{...toSceneDraft(target),referenceIds:[ref('singer'),ref('microphone')]}})
   mocks.addScene.mockClear()
   await generatePreviewImages(p.id,p.revision,[target.id],true,true)
   expect(mocks.addScene.mock.calls[0][1].refOverrides.includeIds).toEqual(expect.arrayContaining([file('singer'),file('microphone'),file('band'),file(SHOT_ANGLES[target.angle!].photo)]))
 })
 it('cada ângulo novo vai ao Flow com a foto do lado certo, sem passar do limite de imagens',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
   const settle=async(done:()=>boolean)=>{for(let i=0;i<40&&!done();i++){await vi.advanceTimersByTimeAsync(1800);for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n);p=syncPreview(p.id)}}
   await settle(()=>p.automation?.status==='review')
   const file=(key:string)=>p.references.find(r=>r.id===p.automation!.references.find(r=>r.key===key)!.referenceId)!.path
   const target=p.scenes.find(s=>s.track==='singer')!.id
   for(const angle of ['high','through','floor','backlight','turned','crowd','edge'] as const){
     p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:target,scene:{...toSceneDraft(p.scenes.find(s=>s.id===target)!),angle}})
     mocks.addScene.mockClear()
     p=await generatePreviewImages(p.id,p.revision,[target],true,true)
     const sent=mocks.addScene.mock.calls[0][1],ids=sent.refOverrides.includeIds as string[]
     expect([angle,['front','left','right','rear'].filter(k=>ids.includes(file(k)))]).toEqual([angle,[SHOT_ANGLES[angle].photo]])
     expect(ids).toEqual(expect.arrayContaining([file('singer'),file('band')]));expect(ids.length).toBeLessThanOrEqual(5)
     expect([angle,sent.imagePrompt.includes('Spatial layout reference')]).toEqual([angle,angle!=='edge'])
     expect(sent.imagePrompt).toContain('CAMERA OPERATOR: '+SHOT_ANGLES[angle].shot)
     await settle(()=>!p.scenes.find(s=>s.id===target)!.generation||p.scenes.find(s=>s.id===target)!.images.some(i=>i.inputRevision===p.scenes.find(s=>s.id===target)!.inputRevision))
   }
 })
 it('sem banda na apresentação, a cena do cantor não leva músicos',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,withBand:false},true,true)
   for(let i=0;i<40&&p.automation?.status!=='review';i++){await vi.advanceTimersByTimeAsync(1800);for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n);p=syncPreview(p.id)}
   expect(mocks.addScene.mock.calls.some(([,o])=>String(o.imagePrompt).includes('BAND LOCK'))).toBe(false)
 })
 it('trocar uma referência mantém o que foi escolhido à mão nas cenas',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   for(let i=0;i<30&&p.automation?.status!=='review';i++){await vi.advanceTimersByTimeAsync(1800);for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n);p=syncPreview(p.id)}
   expect(mocks.addScene.mock.calls.some(([,o])=>String(o.imagePrompt).includes('FULL HOUSE'))).toBe(false)
   const ref=(key:string)=>p.automation!.references.find(r=>r.key===key)!.referenceId!
   const target=p.scenes[0],oldBand=ref('band'),mic=ref('microphone')
   p=await patchPreview(p.id,p.revision,{kind:'updateScene',sceneId:target.id,scene:{...toSceneDraft(target),referenceIds:[mic,oldBand]}})
   const file=path.join(mocks.root,'nova-banda.png');fs.writeFileSync(file,'png')
   p=importAutomaticReference(p.id,p.revision,'band',file)
   expect(ref('band')).not.toBe(oldBand)
   expect(p.scenes.find(s=>s.id===target.id)!.referenceIds).toEqual([mic,ref('band')])
 })
 it('encerrar durante as referências usa a foto oficial de quem ainda não ficou pronto',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   await vi.advanceTimersByTimeAsync(1)
   p=pauseAutomaticPreview(p.id,syncPreview(p.id).revision);await vi.advanceTimersByTimeAsync(4000)
   p=syncPreview(p.id);p=finishAutomaticPreview(p.id,p.revision)
   const sung=p.scenes.find(s=>s.track==='singer')!,source=p.automation!.references.find(r=>r.key==='singer')!.sourceIds
   expect(sung.referenceIds).toEqual(expect.arrayContaining(source))
 })
 it('regenerates a single reference after review without auto-regenerating timeline frames, bumping only affected scenes',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   for(let i=0;i<30&&p.automation?.status!=='review';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   expect(p.scenes.every(s=>s.inputRevision===1&&s.images.length===1)).toBe(true)
   const totalScenesBefore=remoteScenes.length

   p=await regenerateAutomaticReference(p.id,p.revision,{
     key:'band',
     prompt:'Custom photorealistic band sheet in warm tungsten lighting.',
     includeDependents:false,
     confirmedPaidRun:true,
     uploadConsent:true,
   })
   expect(p.automation?.status).toBe('references')
   expect(p.automation?.afterReferences).toBe('review')

   for(let i=0;i<10&&p.automation?.status!=='review';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   // Apenas 1 imagem nova no Flow (somente a referência 'band', sem regenerar automaticamente os frames!)
   expect(remoteScenes.length).toBe(totalScenesBefore+1)
   const bandScenes=p.scenes.filter(s=>(p.automation!.sceneReferences[s.id]??[]).includes('band'))
   const otherScenes=p.scenes.filter(s=>!(p.automation!.sceneReferences[s.id]??[]).includes('band'))
   expect(bandScenes.length).toBeGreaterThan(0)
   expect(bandScenes.every(s=>s.inputRevision===2&&s.images.length===1)).toBe(true)
   expect(otherScenes.every(s=>s.inputRevision===1)).toBe(true)
 })
 it('imports a local PC image into an automatic production reference, preserves history, updates affected scenes, and never alters original file',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   for(let i=0;i<30&&p.automation?.status!=='review';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   const bandBefore=p.automation!.references.find(r=>r.key==='band')!
   const prevRefId=bandBefore.referenceId!
   const localFile=path.join(mocks.root,'banda-custom-pc.png')
   fs.writeFileSync(localFile,Buffer.from([137,80,78,71,13,10,26,10,1,2,3]))
   const callsBefore=mocks.startBatch.mock.calls.length

   p=importAutomaticReference(p.id,p.revision,'band',localFile)
   expect(mocks.startBatch.mock.calls.length).toBe(callsBefore)
   expect(p.automation?.status).toBe('review')
   const bandAfter=p.automation!.references.find(r=>r.key==='band')!
   expect(bandAfter.status).toBe('ready')
   expect(bandAfter.referenceId).toBeTruthy()
   expect(bandAfter.referenceId).not.toBe(prevRefId)
   expect(bandAfter.historyReferenceIds).toEqual([prevRefId,bandAfter.referenceId])
   const importedRef=p.references.find(r=>r.id===bandAfter.referenceId)!
   expect(importedRef.path).not.toBe(localFile)
   expect(fs.existsSync(importedRef.path)).toBe(true)
   expect(fs.readFileSync(localFile)).toEqual(Buffer.from([137,80,78,71,13,10,26,10,1,2,3]))
   const bandScenes=p.scenes.filter(s=>(p.automation!.sceneReferences[s.id]??[]).includes('band'))
   expect(bandScenes.every(s=>s.referenceIds.includes(importedRef.id)&&s.inputRevision===2)).toBe(true)

   // Também permite voltar à versão gerada anteriormente no Flow
   p=selectAutomaticReferenceVersion(p.id,p.revision,'band',prevRefId)
   expect(p.automation!.references.find(r=>r.key==='band')!.referenceId).toBe(prevRefId)
 })
 it('usa Nano Banana 2.1 quando ninguém escolheu o modelo e respeita quem escolheu o padrão do Flow',async()=>{
   let p=await createPreview({projectId:'source',trackId:'track',mode:'manual',importLive:false})
   expect(p.imageModel).toBe('Nano Banana 2.1')
   // Montagem antiga, gravada antes de existir a escolha
   const file=path.join(getPreviewProjectDir(p.id),'plan.json')
   const {imageModel:_unused,...old}=JSON.parse(fs.readFileSync(file,'utf8'))
   fs.writeFileSync(file,JSON.stringify(old))
   p=syncPreview(p.id)
   expect(p.imageModel).toBe('Nano Banana 2.1')
   p=await patchPreview(p.id,p.revision,{kind:'imageModel',imageModel:null})
   expect(syncPreview(p.id).imageModel).toBeNull()
 })
 it('allows switching Flow image model to Nano Banana 2.1 while paused/failed and sends it to subsequent reference and frame jobs',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false,imageModel:'Nano Banana 3'},true,true)
   expect(p.imageModel).toBe('Nano Banana 3')
   await vi.advanceTimersByTimeAsync(1801)
   expect(mocks.addScene.mock.calls.at(-1)?.[1]?.settings?.imageModel).toBe('Nano Banana 3')

   // Pausa a produção automática (ex.: após atingir cota do Nano Banana 3) e troca para Nano Banana 2.1
   p=syncPreview(p.id);p=pauseAutomaticPreview(p.id,p.revision)
   for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
   await vi.advanceTimersByTimeAsync(3600)
   p=syncPreview(p.id)
   const revBeforeModelSwitch=p.revision
   p=await patchPreview(p.id,p.revision,{kind:'imageModel',imageModel:'Nano Banana 2.1'})
   expect(p.imageModel).toBe('Nano Banana 2.1')
   expect(p.revision).toBe(revBeforeModelSwitch)

   // Retoma e verifica que referências restantes e todos os frames passam a usar Nano Banana 2.1
   const callsBeforeResume=mocks.addScene.mock.calls.length
   p=resumeAutomaticPreview(p.id,p.revision,true,true)
   for(let i=0;i<30&&p.automation?.status!=='review';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   const newCalls=mocks.addScene.mock.calls.slice(callsBeforeResume)
   expect(newCalls.length).toBeGreaterThan(0)
   expect(newCalls.every(([,payload])=>payload.settings?.imageModel==='Nano Banana 2.1')).toBe(true)

   // Trocar o modelo para null volta ao padrão do Flow sem perder aprovação
   p=await patchPreview(p.id,p.revision,{kind:'approveDisplayed'})
   p=await patchPreview(p.id,p.revision,{kind:'approve'})
   const approvedRev=p.approvedRevision
   p=await patchPreview(p.id,p.revision,{kind:'imageModel',imageModel:null})
   expect(p.imageModel).toBeNull()
   expect(p.approvedRevision).toBe(approvedRev)
   p=await patchPreview(p.id,p.revision,{kind:'videoModel',videoModel:'Veo 3.1 - Fast'})
   expect(syncPreview(p.id)).toMatchObject({videoModel:'Veo 3.1 - Fast',approvedRevision:approvedRev})
 })
 it('does not mark paused Flow scenes with 0 jobs or definitively failed jobs as uncertain, allowing immediate resume',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   await vi.advanceTimersByTimeAsync(1801)
   expect(remoteScenes.length).toBeGreaterThanOrEqual(2)
   // Cena 0 pausada na fila antes de abrir qualquer job; Cena 1 pausada com job definitivamente falho (ex.: cota atingida)
   remoteScenes[0].status='paused'
   remoteScenes[0].jobs=[]
   remoteScenes[1].status='paused'
   remoteScenes[1].jobs=[{step:'image',status:'failed',reconciliationRequired:false}]
   remoteScenes[1].errorMessage='Quota reached for Nano Banana 3'
   for(let i=2;i<remoteScenes.length;i++)finish(i)
   await vi.advanceTimersByTimeAsync(3600)
   p=syncPreview(p.id)
   expect(p.automation?.references.some(r=>r.status==='uncertain')).toBe(false)
   const failPaused=()=>remoteScenes.forEach(s=>{
     if(s.status!=='queued')return
     s.status='paused';s.jobs=[{step:'image',status:'failed',reconciliationRequired:false}];s.errorMessage='Quota reached for Nano Banana 3'
   })
   for(let i=0;i<400&&p.automation?.status!=='failed';i++){await vi.advanceTimersByTimeAsync(1800);p=syncPreview(p.id);failPaused()}
   expect(p.automation?.status).toBe('failed')
   expect(p.automation?.references.some(r=>r.status==='uncertain')).toBe(false)
   expect(p.automation?.references.filter(r=>r.status==='failed')).toHaveLength(2)

   // Troca para Nano Banana 2.1 e retoma imediatamente sem deadlock de reconciliação
   p=await patchPreview(p.id,p.revision,{kind:'imageModel',imageModel:'Nano Banana 2.1'})
   p=resumeAutomaticPreview(p.id,p.revision,true,true)
   expect(p.automation?.status).toBe('references')
 })
 it('uma imagem sem confirmação não para as outras, não é reenviada e volta à fila quando liberada',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
   for(let i=0;i<24&&!p.scenes.some(s=>s.generation);i++){await vi.advanceTimersByTimeAsync(1800);p=syncPreview(p.id);if(!p.scenes.some(s=>s.generation))for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)}
   const stuck=p.scenes.find(s=>s.generation)!,flowId=stuck.generation!.flowSceneId
   const remote=remoteScenes.find(r=>r.id===flowId)!
   remote.status='paused';remote.jobs=[{step:'image',status:'reconciliation_required',reconciliationRequired:true}]
   for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)
   const sent=mocks.addScene.mock.calls.length
   await vi.advanceTimersByTimeAsync(1800)
   p=syncPreview(p.id)
   expect(p.automation?.status).toBe('frames')
   expect(mocks.addScene.mock.calls.length).toBeGreaterThan(sent)
   expect(p.scenes.find(s=>s.id===stuck.id)!.generation).toMatchObject({status:'uncertain',flowSceneId:flowId})
   mocks.reconcileSceneImage.mockResolvedValue('blocked_transient')
   mocks.acknowledgeSceneReconciliation.mockImplementation(()=>{remote.status='failed';remote.jobs=[{step:'image',status:'failed',reconciliationRequired:false}];return null})
   p=await reconcilePreviewFlow(p.id,p.revision,true)
   expect(p.automation?.status).toBe('frames')
   for(let i=0;i<30&&p.automation?.status==='frames';i++){for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n);await vi.advanceTimersByTimeAsync(1800);p=syncPreview(p.id)}
   expect(p.automation?.status).toBe('review')
   expect(p.scenes.every(s=>s.images.length===1)).toBe(true)
 })
 it('três imagens sem confirmação param a criação: o problema é do Flow',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
   for(let i=0;i<24&&!p.scenes.some(s=>s.generation);i++){await vi.advanceTimersByTimeAsync(1800);p=syncPreview(p.id);if(!p.scenes.some(s=>s.generation))for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)}
   const wave=p.scenes.filter(s=>s.generation)
   expect(wave).toHaveLength(3)
   for(const s of wave){const r=remoteScenes.find(r=>r.id===s.generation!.flowSceneId)!;r.status='paused';r.jobs=[{step:'image',status:'reconciliation_required',reconciliationRequired:true}]}
   const sent=mocks.addScene.mock.calls.length
   await vi.advanceTimersByTimeAsync(5400)
   p=syncPreview(p.id)
   expect(p.automation?.status).toBe('failed')
   expect(mocks.addScene.mock.calls.length).toBe(sent)
 })
 it('reconciles uncertain scenes against Flow evidence with 0 credits and allows explicit unlock after manual verification',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   // Avança até a fase de frames (com 2+ frames enfileirados)
   for(let i=0;i<24&&p.automation?.phase!=='frames';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
     p=syncPreview(p.id)
   }
   await vi.advanceTimersByTimeAsync(1801)
   p=syncPreview(p.id)
   const frameFlowIds=p.scenes.filter(s=>s.generation?.flowSceneId).map(s=>s.generation!.flowSceneId)
   expect(frameFlowIds.length).toBeGreaterThanOrEqual(2)
   const firstIdx=remoteScenes.findIndex(r=>r.id===frameFlowIds[0])
   const secondIdx=remoteScenes.findIndex(r=>r.id===frameFlowIds[1])
   // Frame 0: terminou no Flow mas precisava reconciliar; Frame 1: post_submit_uncertain genuíno
   remoteScenes[firstIdx].status='paused'
   remoteScenes[firstIdx].jobs=[{step:'image',status:'reconciliation_required',reconciliationRequired:true}]
   remoteScenes[secondIdx].status='paused'
   remoteScenes[secondIdx].jobs=[{step:'image',status:'reconciliation_required',reconciliationRequired:true}]
   for(const id of frameFlowIds.slice(2)){
     const idx=remoteScenes.findIndex(r=>r.id===id)
     if(idx>=0)finish(idx)
   }
   await vi.advanceTimersByTimeAsync(3600)
   p=syncPreview(p.id)
   for(let i=0;i<30&&p.automation?.status==='frames';i++){await vi.advanceTimersByTimeAsync(1800);for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n);p=syncPreview(p.id)}
   // As outras cenas saem todas; só no fim a produção para à espera das duas.
   expect(p.automation?.status).toBe('failed')
   expect(p.scenes.filter(s=>!s.images.length)).toHaveLength(2)
   expect(p.scenes.filter(s=>s.generation?.status==='uncertain')).toHaveLength(2)
   expect(()=>resumeAutomaticPreview(p.id,p.revision,true,true)).toThrow(/sem confirmação do Flow/)

   // 1) Reconciliação por evidência (confirmResetUnverified=false): recupera frame 0 sem gastar créditos; frame 1 continua bloqueado
   const startCallsBefore=mocks.startBatch.mock.calls.length
   mocks.reconcileSceneImage.mockImplementation(async(sceneId:string)=>{
     if(sceneId===frameFlowIds[0]){finish(firstIdx);return 'handled'}
     return 'blocked_transient'
   })
   p=await reconcilePreviewFlow(p.id,p.revision,false)
   expect(mocks.startBatch.mock.calls.length).toBe(startCallsBefore)
   expect(mocks.reconcileSceneImage).toHaveBeenCalledWith(frameFlowIds[0])
   expect(mocks.reconcileSceneImage).toHaveBeenCalledWith(frameFlowIds[1])
   expect(p.scenes.find(s=>s.generation?.flowSceneId===frameFlowIds[0])?.generation?.status).toBe('ready')
   expect(p.scenes.filter(s=>s.generation?.status==='uncertain')).toHaveLength(1)
   expect(()=>resumeAutomaticPreview(p.id,p.revision,true,true)).toThrow(/sem confirmação do Flow/)

   // 2) Liberação explícita após conferência humana no Flow (confirmResetUnverified=true)
   mocks.acknowledgeSceneReconciliation.mockImplementation((sceneId:string)=>{
     const target=remoteScenes.find(r=>r.id===sceneId)
     if(target){target.status='failed';target.jobs=[{step:'image',status:'failed',reconciliationRequired:false}]}
     return null
   })
   p=await reconcilePreviewFlow(p.id,p.revision,true)
   expect(mocks.acknowledgeSceneReconciliation).toHaveBeenCalledWith(frameFlowIds[1])
   expect(p.scenes.filter(s=>s.generation?.status==='uncertain')).toHaveLength(0)
   expect(p.automation?.error).toBeUndefined()

   // Agora pode trocar o modelo para Nano Banana 2.1 e retomar normalmente
   p=await patchPreview(p.id,p.revision,{kind:'imageModel',imageModel:'Nano Banana 2.1'})
   p=resumeAutomaticPreview(p.id,p.revision,true,true)
   expect(p.automation?.status).toBe('frames')
 })

 it('recupera automaticamente plan.json preenchido com bytes nulos a partir de plan.json.bak',async()=>{
   let p=await createPreview({projectId:'source',trackId:'track',mode:'manual',importLive:false})
   p=await patchPreview(p.id,p.revision,{kind:'mode',mode:'assisted'})
   const planPath=path.join(mocks.root,'atlas-preview',p.id,'plan.json')
   const bakPath=planPath+'.bak'
   expect(fs.existsSync(bakPath)).toBe(true)

   // Simula queda repentina no NTFS que zera plan.json mantendo o tamanho
   fs.writeFileSync(planPath,Buffer.alloc(352_070,0))
   const recovered=readPreviewPlan(p.id)
   expect(recovered.id).toBe(p.id)
   expect(catalogPreview().previews.some(item=>item.id===p.id)).toBe(true)
   // Arquivo principal restaurado em disco
   expect(JSON.parse(fs.readFileSync(planPath,'utf8')).id).toBe(p.id)
 })

 it('trocar a referência do cantor no início limpa o figurino antigo da ideia, invalida ângulos dependentes e nunca herda a referência antiga',async()=>{
   vi.useFakeTimers();castFixture()
   const concept={
     title:'De Frente',story:'Show',mood:'Calma',
     wardrobeSinger:'Pulôver verde-limão com broche branco',wardrobeSecond:'',wardrobeBand:'Moletom violeta',
     scenery:'Velódromo coberto',props:'Microfone preto',lighting:'Luz branca',
     palette:'Verde-limão vivo no cantor e violeta na pista',camera:'50mm',audience:'Público',moments:[],
   }
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false,concept},true,true)
   // Avança até concluir as referências (pausa antes de gerar frames)
   for(let i=0;i<24&&p.automation?.phase!=='frames';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
     p=syncPreview(p.id)
   }
   p=pauseAutomaticPreview(p.id,p.revision)
   await vi.advanceTimersByTimeAsync(3600)
   p=syncPreview(p.id)
   // Garante que nenhuma cena ainda teve imagem (ainda no início)
   expect(p.scenes.every(s=>s.images.length===0)).toBe(true)
   const oldSingerId=p.automation!.references.find(r=>r.key==='singer')!.referenceId!
   const oldFrontId=p.automation!.references.find(r=>r.key==='front')!.referenceId!

   // 1) Importa novo look do cantor do PC ainda antes dos frames: dependentes (front/left/right/rear) são invalidados!
   const customLook=path.join(mocks.root,'jaqueta-roxa.png')
   fs.writeFileSync(customLook,Buffer.from([137,80,78,71,1,2,3]))
   p=importAutomaticReference(p.id,p.revision,'singer',customLook)
   const singerAfterImport=p.automation!.references.find(r=>r.key==='singer')!
   const frontAfterImport=p.automation!.references.find(r=>r.key==='front')!
   expect(singerAfterImport.referenceId).not.toBe(oldSingerId)
   expect(p.automation!.config.concept!.wardrobeSinger).toBe('')
   expect(p.automation!.config.concept!.palette).toBe('')
   // Dependentes gerados com o look antigo voltam para 'waiting' e a produção pausa na fase de referências
   expect(frontAfterImport.status).toBe('waiting')
   expect(frontAfterImport.referenceId).toBeUndefined()
   expect(frontAfterImport.historyReferenceIds).toContain(oldFrontId)
   expect(frontAfterImport.prompt).not.toContain('Verde-limão vivo no cantor')
   expect(p.automation!.phase).toBe('references')
   expect(p.automation!.status).toBe('paused')
   // Cenas do cantor já escritas não mantêm a paleta antiga com a roupa descartada
   for(const s of p.scenes.filter(x=>x.track==='singer')){
     expect(s.imagePrompt).not.toContain('Verde-limão vivo no cantor')
   }

   // 1ª retomada: recria os ângulos dependentes com o novo look e pausa para revisão antes dos frames
   mocks.addScene.mockClear()
   p=resumeAutomaticPreview(p.id,p.revision,true,true)
   for(let i=0;i<30&&p.automation?.status==='references';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
     p=syncPreview(p.id)
   }
   expect(p.automation?.phase).toBe('frames')
   expect(p.automation?.status).toBe('paused')
   expect(p.scenes.every(s=>s.images.length===0)).toBe(true)

   // 2ª retomada: gera todas as cenas usando APENAS o novo look e os novos ângulos, nunca os antigos
   p=resumeAutomaticPreview(p.id,p.revision,true,true)
   for(let i=0;i<60&&p.automation?.status!=='review';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let idx=0;idx<remoteScenes.length;idx++)if(remoteScenes[idx].status==='queued')finish(idx)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   const oldSingerPath=p.references.find(r=>r.id===oldSingerId)!.path
   const oldFrontPath=p.references.find(r=>r.id===oldFrontId)!.path
   const newSingerPath=p.references.find(r=>r.id===singerAfterImport.referenceId)!.path
   for(const [,payload] of mocks.addScene.mock.calls){
     expect(payload.refOverrides.includeIds).not.toContain(oldSingerPath)
     expect(payload.refOverrides.includeIds).not.toContain(oldFrontPath)
   }
   const singerCalls=mocks.addScene.mock.calls.filter(([,payload])=>payload.refOverrides.includeIds.includes(newSingerPath))
   expect(singerCalls.length).toBeGreaterThan(0)

   // 2) Depois de pronto (review), importar outro look sem refazer Palco completo: generatePreviewImages recusa anexar Palco completo desatualizado!
   const secondLook=path.join(mocks.root,'jaqueta-preta.png')
   fs.writeFileSync(secondLook,Buffer.from([137,80,78,71,4,5,6]))
   const staleFrontBefore=p.automation!.references.find(r=>r.key==='front')!.referenceId!
   const staleFrontPath=p.references.find(r=>r.id===staleFrontBefore)!.path
   const stagePath=p.references.find(r=>r.id===p.automation!.references.find(r=>r.key==='stage')!.referenceId)!.path
   p=importAutomaticReference(p.id,p.revision,'singer',secondLook)
   const thirdSingerId=p.automation!.references.find(r=>r.key==='singer')!.referenceId!
   const thirdSingerPath=p.references.find(r=>r.id===thirdSingerId)!.path
   const singerScene=p.scenes.find(s=>s.track==='singer')!
   mocks.addScene.mockClear()
   await generatePreviewImages(p.id,p.revision,[singerScene.id],true,true)
   const sent=mocks.addScene.mock.calls[0]![1]
   expect(sent.refOverrides.includeIds).toContain(thirdSingerPath)
   expect(sent.refOverrides.includeIds).toContain(stagePath)
   expect(sent.refOverrides.includeIds).not.toContain(oldSingerPath)
   expect(sent.refOverrides.includeIds).not.toContain(newSingerPath)
   expect(sent.refOverrides.includeIds).not.toContain(staleFrontPath)
   expect(sent.imagePrompt).toContain('WARDROBE LOCK:')
 })
 it('persists chosen aiProvider without losing revision or approval and passes the switched provider on resume',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   const rev0=p.revision
   p=await patchPreview(p.id,p.revision,{kind:'aiProvider',provider:'claude'})
   expect(p.aiProvider).toBe('claude')
   expect(p.revision).toBe(rev0)
   expect(syncPreview(p.id).aiProvider).toBe('claude')

   const seenProviders:(string|null|undefined)[]=[]
   let attempt=0
   setPreviewSceneWriter(async input=>{
     seenProviders.push(input.project.aiProvider)
     attempt++
     if(attempt===1)throw new Error('Claude usage limit reached')
     return {scenes:input.scenes,provider:input.project.aiProvider??'codex',written:input.scenes.length,memories:0}
   })
   try{
     p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
     await vi.advanceTimersByTimeAsync(200)
     p=syncPreview(p.id)
     expect(p.automation?.status).toBe('failed')
     expect(seenProviders).toEqual(['claude'])

     // Troca a IA enquanto a produção está falha e retoma com o novo provedor
     p=await patchPreview(p.id,p.revision,{kind:'aiProvider',provider:'codex'})
     expect(p.aiProvider).toBe('codex')
     p=resumeAutomaticPreview(p.id,p.revision,true,true)
     await vi.advanceTimersByTimeAsync(200)
     p=syncPreview(p.id)
     expect(seenProviders).toEqual(['claude','codex'])
     expect(p.automation?.direction?.provider).toBe('codex')
   }finally{
     setPreviewSceneWriter(null)
   }
 })
 it('resets an approved production back to editable Idea, cleans generated references and lets the user start a new idea',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   const officialIds=p.references.map(r=>r.id)
   const concept={
     title:'Pés no Chão',story:'História inicial',mood:'Firme',
     wardrobeSinger:'Túnica cinza',wardrobeSecond:'',wardrobeBand:'Lã escura',
     scenery:'Galpão de madeira',props:'Cadeira baixa',lighting:'Âmbar quente',palette:'Grafite e âmbar',
     camera:'35mm',audience:'Plateia atenta',moments:[{start:0,end:12,title:'Abertura',idea:'Entrada no tablado'}],
   }
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,concept},true,true)
   // Enquanto está rodando, não pode resetar antes de pausar
   expect(()=>resetAutomaticToIdea(p.id,p.revision)).toThrow(/Pause/)

   // Avança todas as referências e encerra em revisão
   for(let i=0;i<16&&p.automation?.phase!=='frames';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)
     p=syncPreview(p.id)
   }
   p=pauseAutomaticPreview(p.id,p.revision)
   await vi.advanceTimersByTimeAsync(1800)
   for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)
   p=syncPreview(p.id)
   expect(p.references.length).toBeGreaterThan(officialIds.length)
   expect(p.scenes.length).toBeGreaterThan(0)

   // Refazer a ideia limpa automação, cenas e referências geradas, preservando as oficiais e concept.json
   p=resetAutomaticToIdea(p.id,p.revision)
   expect(p.automation).toBeUndefined()
   expect(p.scenes).toHaveLength(0)
   expect(p.approvedRevision).toBeNull()
   expect(p.references.map(r=>r.id)).toEqual(officialIds)
   const activeLayout=p.layouts.find(l=>l.id===p.layoutId)!
   expect(activeLayout.backdropRefId).toBeNull()
   expect(activeLayout.entities.find(e=>e.kind==='singer')?.referenceIds).toContain(officialIds[0])

   const storedConcept=JSON.parse(fs.readFileSync(path.join(getPreviewProjectDir(p.id),'concept.json'),'utf8'))
   expect(storedConcept.idea.title).toBe('Pés no Chão')
   expect(storedConcept.config.presentation).toBe('show')

   // Permite aprovar e iniciar uma nova ideia logo em seguida
   const secondConcept={...concept,title:'Noite de Pedra',wardrobeSinger:'Sobretudo azul marinho'}
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,concept:secondConcept},true,true)
   expect(p.automation?.config.concept?.title).toBe('Noite de Pedra')
 })
 it('allows editing and regenerating one reference in Visual even while another unrelated reference is failed',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   await vi.advanceTimersByTimeAsync(1801)
   // Primeira onda: singer pronto, band falho (em todas as tentativas), stage pronto
   const bandKey='band'
   const failBandFinishRest=()=>{
     const live=syncPreview(p.id)
     const bandSceneId=live.automation!.references.find(r=>r.key===bandKey)?.flowSceneId
     for(const scene of remoteScenes){
       if(scene.status!=='queued')continue
       if(scene.id===bandSceneId){
         scene.status='failed'
         scene.jobs=[{step:'image',status:'failed',reconciliationRequired:false}]
         scene.errorMessage='Generation failed'
       }else{
         finish(remoteScenes.indexOf(scene))
       }
     }
   }
   failBandFinishRest()
   for(let i=0;i<400&&p.automation?.status!=='failed';i++){await vi.advanceTimersByTimeAsync(1800);p=syncPreview(p.id);failBandFinishRest()}
   expect(p.automation?.status).toBe('failed')
   expect(p.automation?.references.find(r=>r.key==='singer')?.status).toBe('ready')
   expect(p.automation?.references.find(r=>r.key==='band')?.status).toBe('failed')

   // Atualiza o prompt do cantor durante a etapa Visual parada por falha em outra referência
   const edited=updateAutomaticReferencePrompt(p.id,p.revision,{key:'singer',adjustment:'dark navy wool coat with silver clasp'})
   p=edited.project
   expect(p.automation?.references.find(r=>r.key==='singer')?.prompt).toContain('dark navy wool coat with silver clasp')

   // Regenera apenas o cantor sem travar no band falho
   const scenesBefore=remoteScenes.length
   p=await regenerateAutomaticReference(p.id,p.revision,{key:'singer',includeDependents:true,confirmedPaidRun:true,uploadConsent:true})
   expect(p.automation?.status).toBe('references')
   await vi.advanceTimersByTimeAsync(1801)
   expect(remoteScenes.length).toBe(scenesBefore+1)
   finish(remoteScenes.length-1)
   await vi.advanceTimersByTimeAsync(1801)
   p=syncPreview(p.id)
   expect(p.automation?.references.find(r=>r.key==='singer')?.status).toBe('ready')
   expect(p.automation?.references.find(r=>r.key==='singer')?.historyReferenceIds).toHaveLength(2)
   expect(p.automation?.references.find(r=>r.key==='band')?.status).toBe('failed')
   expect(p.automation?.status).toBe('paused')
 })
 it('uma cena que falha no Flow não para as outras e a montagem abre em revisão com a cena marcada como falha',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null},true,true)
   // Avança até a primeira onda de frames
   for(let i=0;i<24&&!p.scenes.some(s=>s.generation);i++){
     await vi.advanceTimersByTimeAsync(1800)
     p=syncPreview(p.id)
     if(!p.scenes.some(s=>s.generation))for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)
   }
   expect(p.scenes.length).toBeGreaterThan(3)
   const failedScene=p.scenes.find(s=>s.generation)!,failedFlowId=failedScene.generation!.flowSceneId
   const remote=remoteScenes.find(r=>r.id===failedFlowId)!
   remote.status='failed'
   remote.jobs=[{step:'image',status:'failed',reconciliationRequired:false}]
   remote.errorMessage='Generation blocked by safety filter'
   for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)

   // Próxima onda continua normalmente sem reenviar a cena que falhou
   const sentAfterFirstWave=mocks.addScene.mock.calls.length
   await vi.advanceTimersByTimeAsync(1800)
   p=syncPreview(p.id)
   expect(p.automation?.status).toBe('frames')
   expect(mocks.addScene.mock.calls.length).toBeGreaterThan(sentAfterFirstWave)
   expect(p.scenes.find(s=>s.id===failedScene.id)?.generation).toMatchObject({status:'failed',flowSceneId:failedFlowId,error:'Generation blocked by safety filter'})

   // Conclui todas as demais cenas até finalizar em revisão
   for(let i=0;i<30&&p.automation?.status==='frames';i++){
     for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)
     await vi.advanceTimersByTimeAsync(1800)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   const done=p.scenes.filter(s=>s.id!==failedScene.id)
   expect(done.length).toBeGreaterThan(0)
   expect(done.every(s=>s.images.length===1)).toBe(true)
   const stillFailed=p.scenes.find(s=>s.id===failedScene.id)!
   expect(stillFailed.images).toHaveLength(0)
   expect(stillFailed.generation?.status).toBe('failed')
   expect(stillFailed.generation?.error).toBe('Generation blocked by safety filter')
 })
 it('se nenhuma cena do clipe conseguir gerar imagem, para em falha em vez de abrir revisão vazia',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   for(let i=0;i<24&&!p.scenes.some(s=>s.generation);i++){
     await vi.advanceTimersByTimeAsync(1800)
     p=syncPreview(p.id)
     if(!p.scenes.some(s=>s.generation))for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)
   }
   for(let i=0;i<30&&p.automation?.status==='frames';i++){
     for(const r of remoteScenes)if(r.status==='queued'){r.status='failed';r.jobs=[{step:'image',status:'failed',reconciliationRequired:false}];r.errorMessage='Quota reached'}
     await vi.advanceTimersByTimeAsync(1800)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('failed')
   expect(p.automation?.error).toMatch(/Nenhuma cena foi concluída/)
   expect(p.scenes.every(s=>!s.images.length)).toBe(true)
 })
 it('limpa figurino antigo de motion e videoPrompt ao editar imagePrompt manualmente ou regenerar look',async()=>{
   vi.useFakeTimers();castFixture()
   let p=await createPreview({projectId:'source',trackId:'track',mode:'automatic',importLive:false})
   p=await startAutomaticPreview(p.id,p.revision,{...config,formation:'solo',secondaryChannelId:null,audience:false},true,true)
   for(let i=0;i<30&&p.automation?.status!=='review';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   const singerScene=p.scenes.find(s=>s.track==='singer')!
   p=await patchPreview(p.id,p.revision,{
     kind:'updateScene',
     sceneId:singerScene.id,
     scene:{
       ...toSceneDraft(singerScene),
       videoPrompt:'Slow dolly. He wears the approved lime-green ribbed silk pullover with a small white ceramic brooch.',
       motion:[{start:0,end:singerScene.end-singerScene.start,camera:'Slow dolly',action:'Catch him mid-word. He wears the approved lime-green ribbed silk pullover with a small white ceramic brooch.'}],
     },
   })
   // Ao regenerar a referência do cantor, cleanScenesForChangedReferences limpa também motion e videoPrompt
   p=await regenerateAutomaticReference(p.id,p.revision,{key:'singer',adjustment:'burgundy suede jacket over dark t-shirt',includeDependents:false,confirmedPaidRun:true,uploadConsent:true})
   for(let i=0;i<10&&p.automation?.status!=='review';i++){
     await vi.advanceTimersByTimeAsync(1800)
     for(let n=0;n<remoteScenes.length;n++)if(remoteScenes[n].status==='queued')finish(n)
     p=syncPreview(p.id)
   }
   expect(p.automation?.status).toBe('review')
   const afterRef=p.scenes.find(s=>s.id===singerScene.id)!
   expect(afterRef.videoPrompt).not.toMatch(/lime-green|pullover|brooch/i)
   expect(afterRef.motion[0]!.action).not.toMatch(/lime-green|pullover|brooch/i)
   expect(afterRef.motion[0]!.action).toContain('Catch him mid-word.')

   // Edição manual de imagePrompt (como no SceneInspector, sem mexer em motion) limpa motion[0].action vencido mantendo camera
   p=await patchPreview(p.id,p.revision,{
     kind:'updateScene',
     sceneId:singerScene.id,
     scene:{...toSceneDraft(afterRef),imagePrompt:'Completely rewritten burgundy concert frame.'},
   })
   const afterManual=p.scenes.find(s=>s.id===singerScene.id)!
   expect(afterManual.motion[0]!.camera).toBe('Slow dolly')
   expect(afterManual.motion[0]!.action).toBe('')
 })

 it('cena com referências marcadas no checklist (ex.: Banda + Palco em B-roll) envia todas elas e aplica BAND LOCK sem B-ROLL LOCK',async()=>{
   let p=await createPreview({projectId:'source',trackId:'track',mode:'manual',importLive:false})
   for(const [name,role] of [['set','stage'],['band','band'],['front','camera']] as const){
     const file=path.join(mocks.root,name+'.png');fs.writeFileSync(file,'png')
     p=importPreviewReference(p.id,p.revision,file,role)
   }
   const [setRef,bandRef,frontRef]=p.references
   const layout=structuredClone(p.layouts.at(-1)!)
   layout.backdropRefId=setRef.id
   layout.entities.push({id:'mus-1',name:'Lucas (guitarra)',kind:'musician',position:{x:2,y:1,z:0},rotation:0,height:1.8,locked:false,referenceIds:[bandRef.id]})
   p=await patchPreview(p.id,p.revision,{kind:'layout',layout,applyToUnlocked:true})
   p=await patchPreview(p.id,p.revision,{
     kind:'addScene',
     scene:{title:'Solo guitarra',track:'broll',start:0,end:4,imagePrompt:'Guitarist playing solo in studio.',videoPrompt:'',engine:'flow',layoutId:p.layoutId,cameraId:layout.cameras[0].id,referenceIds:[bandRef.id,setRef.id,frontRef.id],motion:[],locked:false},
   })
   expect(p.scenes[0]!.exactReferences).toBe(true)
   await generatePreviewImages(p.id,p.revision,[p.scenes[0]!.id],true,true)
   const sent=mocks.addScene.mock.calls.at(-1)![1]
   expect(sent.refOverrides.includeIds).toEqual(expect.arrayContaining([bandRef.path,setRef.path,frontRef.path]))
   expect(sent.imagePrompt).toContain('BAND LOCK: the attached band sheet shows the only musicians of this video: Lucas (guitarra)')
   expect(sent.imagePrompt).not.toContain('B-ROLL LOCK:')
 })
})
