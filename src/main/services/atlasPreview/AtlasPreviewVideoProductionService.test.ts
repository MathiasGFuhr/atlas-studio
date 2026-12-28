import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach,afterEach,describe,it,expect,vi } from 'vitest'
import type { PreviewProject, PreviewScene } from '../../../shared/atlasPreview/contracts'
import { defaultStage } from '../../../shared/atlasPreview/stageGeometry'
import { createEmptyTimeline, normalizeTimeline } from '../../../shared/editor/timelineOps'

const mock=vi.hoisted(()=>({
  root:'',p:null as unknown as PreviewProject,
  comfyConfig:{workflowPreset:'ltx-2.3-hq-a',durationPadding:1,queueSize:7,workflowMapping:{},baseUrl:'http://comfy',lipsyncRunpodAutomatic:false,hasRunpodApiKey:false} as Record<string,unknown>,
  comfyStart:vi.fn(),comfyView:vi.fn(),comfyPause:vi.fn(),comfyResume:vi.fn(),comfyCancel:vi.fn(),comfyList:vi.fn(),
  flowCreate:vi.fn(),flowAdd:vi.fn(),flowStart:vi.fn(),flowPause:vi.fn(),flowResume:vi.fn(),flowCancel:vi.fn(),flowGet:vi.fn(),flowAck:vi.fn(),register:vi.fn(),
  checkOwner:vi.fn(),ffmpeg:vi.fn(),probe:vi.fn(),importMedia:vi.fn(),editorCreate:vi.fn(),editorGet:vi.fn(),editorList:vi.fn(),editorUpdate:vi.fn(),editorRecord:vi.fn(),editorOriginal:vi.fn(),
  capabilities:vi.fn(),ensureFlow:vi.fn(),sourceFolder:null as string|null,
}))
vi.mock('./AtlasPreviewService',()=>({getPreviewProjectDir:(id:string)=>id==='preview'?mock.root:mock.root+'/'+id,readPreviewPlan:()=>structuredClone(mock.p),ensurePreviewVideoFlow:mock.ensureFlow}))
vi.mock('../security/ownerStationGate',()=>({ownerStationGate:{assertAllowed:mock.checkOwner}}))
vi.mock('../comfy',()=>({comfyQueueService:{startBatch:mock.comfyStart,view:mock.comfyView,pause:mock.comfyPause,resume:mock.comfyResume,cancel:mock.comfyCancel,listViews:mock.comfyList}}))
vi.mock('../comfy/comfyStore',()=>({sqliteComfyStore:{getConfig:()=>({...mock.comfyConfig}),getWorkflow:()=>({})}}))
vi.mock('../flow/video/FlowVideoQueueService',()=>({flowVideoQueueService:{
  getActiveProviderId:()=> 'flowpilot',getActiveProvider:()=>({isMock:false,capabilitiesForDispatch:mock.capabilities}),
  createBatch:mock.flowCreate,addScene:mock.flowAdd,startBatch:mock.flowStart,pauseBatch:mock.flowPause,resumeBatch:mock.flowResume,cancelPendingOrActive:mock.flowCancel,acknowledgeSceneReconciliation:mock.flowAck,
}}))
vi.mock('../../repositories/flowVideoRepository',()=>({flowVideoRepository:{getBatch:mock.flowGet}}))
vi.mock('../../repositories/flowImagesRegistry',()=>({flowImagesRegistry:{registerImage:mock.register}}))
vi.mock('../audio/ffmpeg',()=>({runFfmpeg:mock.ffmpeg}))
vi.mock('../editor/editorMedia',()=>({probeEditorMedia:mock.probe,importEditorMedia:mock.importMedia}))
vi.mock('../../repositories/editorRepository',()=>({editorRepository:{createProject:mock.editorCreate,getProject:mock.editorGet,listProjects:mock.editorList,updateProject:mock.editorUpdate,recordAiAssembledTimeline:mock.editorRecord,getAiOriginalTimeline:mock.editorOriginal}}))
vi.mock('../../repositories/projectRepository',()=>({projectRepository:{get:(id:string)=>id==='live-music'?{id,projectFolderPath:mock.sourceFolder}:null}}))
vi.mock('../media/localImageUrl',()=>({toAtlasMediaUrl:(f:string)=>'atlas-media://'+f}))
import { getPreviewVideos,preparePreviewVideos,controlPreviewVideos,onPreviewDelivered,previewGpuUrl,withPreviewVideoActivity } from './AtlasPreviewVideoProductionService'

let comfy:any,flow:any,editor:any,sourceVideo:string
const tick=()=>vi.advanceTimersByTimeAsync(2000)
beforeEach(()=>{
  vi.useFakeTimers();vi.clearAllMocks()
  mock.comfyConfig={workflowPreset:'ltx-2.3-hq-a',durationPadding:1,queueSize:7,workflowMapping:{},baseUrl:'http://comfy',lipsyncRunpodAutomatic:false,hasRunpodApiKey:false}
  mock.root=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-preview-video-'))
  const music=path.join(mock.root,'master.wav'),frame=path.join(mock.root,'frame.png')
  sourceVideo=path.join(mock.root,'render.mp4')
  for(const f of [music,frame,sourceVideo])fs.writeFileSync(f,'fixture')
  let n=0
  const layout=defaultStage(()=>String(++n),['Daniel'],[])
  const make=(id:string,track:PreviewScene['track'],start:number,end:number,engine:PreviewScene['engine']):PreviewScene=>({
    id,track,start,end,engine,title:id,layoutId:layout.id,cameraId:layout.cameras[0].id,videoPrompt:'Slow dolly',imagePrompt:'Concert',referenceIds:[],motion:[],locked:false,
    inputRevision:1,images:[{id:'img-'+id,path:frame,url:'atlas-media://frame',inputRevision:1,createdAt:'now'}],chosenImageId:'img-'+id,generation:null,
  })
  mock.p={schemaVersion:1,id:'preview',sourceProjectId:'live-music',trackId:'music',sourceChannelId:'channel',name:'Música',channelName:'Daniel',masterPath:music,masterUrl:'atlas-media://master',duration:10,mode:'manual',revision:1,approvedRevision:1,
    layoutId:layout.id,layouts:[layout],references:[],scenes:[make('cantor','singer',0,6,'comfy'),make('plateia','audience',6,10,'flow')],captions:[{start:1,end:3,text:'Verso'}],flowProjectId:'flow-preview',flowBatchId:'frames',createdAt:'now',updatedAt:'now'}
  comfy=null;flow=null;editor=null;mock.sourceFolder=null
  previewGpuUrl('preview','http://comfy-do-preview')
  mock.checkOwner.mockResolvedValue(undefined)
  mock.ensureFlow.mockReturnValue({id:'frames',projectId:'flow-preview',flowProjectId:'remote-preview',defaultSettings:{videoModel:'Veo 3.1 - Lite [Lower Priority]'}})
  mock.ffmpeg.mockImplementation(async(args:string[])=>fs.writeFileSync(args.at(-1)!,'wav'))
  mock.probe.mockResolvedValue({kind:'video',duration:8,width:1600,height:896,fps:30})
  mock.comfyStart.mockImplementation(input=>{
    comfy={batch:{id:'comfy-batch',status:'running'},jobs:input.scenes.map((s:any)=>({refId:s.refId,status:'pending'}))}
    return comfy
  })
  mock.comfyView.mockImplementation(()=>comfy)
  mock.comfyList.mockImplementation(()=>comfy?[comfy]:[])
  mock.comfyPause.mockImplementation(()=>{if(comfy)comfy.batch.status='paused'})
  mock.flowGet.mockImplementation(id=>id==='frames'?mock.ensureFlow():flow)
  mock.capabilities.mockResolvedValue({connected:true,authenticated:true,imageToVideo:{supported:true,models:[{id:'Veo 3.1 - Lite [Lower Priority]',durations:[4,6,8]}]}})
  mock.flowCreate.mockImplementation(input=>flow={...input,id:'flow-videos',status:'idle',scenes:[]})
  mock.flowAdd.mockImplementation((_id,input)=>{flow.scenes.push({...input,id:'flow-scene-'+flow.scenes.length,status:'draft',jobs:[],assets:[]});return flow})
  mock.register.mockImplementation(input=>({...input,id:'ref-approved',fileHash:'hash',exists:true}))
  mock.flowStart.mockImplementation(async()=>{flow.status='running';flow.scenes.forEach((s:any)=>s.status='generating_video');return flow})
  mock.importMedia.mockImplementation(async input=>({errors:[],assets:input.paths.map((f:string)=>({id:'asset-'+path.basename(f),sourcePath:f,duration:f.endsWith('.wav')?10:8}))}))
  mock.editorCreate.mockImplementation(input=>editor={...input,id:'editor-preview',timeline:createEmptyTimeline(),timelineVersion:1})
  mock.editorGet.mockImplementation(()=>editor)
  mock.editorList.mockReturnValue([])
  mock.editorUpdate.mockImplementation((_id,patch)=>{editor={...editor,timeline:patch.timeline,timelineVersion:editor.timelineVersion+1};return editor})
  mock.editorRecord.mockImplementation((_id,timeline)=>{editor.hasAiOriginalSnapshot=true;editor.original=timeline})
  mock.editorOriginal.mockImplementation(()=>editor.original)
})
afterEach(()=>{vi.useRealTimers();fs.rmSync(mock.root,{recursive:true,force:true})})

describe('Atlas Preview - produção isolada até o Editor',()=>{
  it('avisa no catálogo que há vídeos sendo gerados, só enquanto a geração anda',async()=>{
    const run=()=>withPreviewVideoActivity({sources:[],previews:[{id:'preview'} as never]}).previews[0].videoRun
    await preparePreviewVideos('preview',1)
    expect(run()).toBeUndefined()
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(run()).toEqual({ready:0,total:2})
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo};comfy.batch.status='done'
    await tick()
    expect(run()).toEqual({ready:1,total:2})
    mock.flowPause.mockImplementation(()=>{flow.status='paused'})
    await controlPreviewVideos('preview',1,'pause',false)
    expect(run()).toBeUndefined()
  })
  it('keeps one GPU address per preview and never borrows the global one',async()=>{
    expect(previewGpuUrl('outro')).toBe('')
    expect(previewGpuUrl('preview')).toBe('http://comfy-do-preview')
    expect(()=>previewGpuUrl('preview','file:///c:/x')).toThrow('endereço')
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true)
    await tick()
    expect(mock.comfyStart).toHaveBeenCalledWith(expect.objectContaining({baseUrl:'http://comfy-do-preview'}))
    await controlPreviewVideos('preview',1,'pause',false)
  })
  it('does not send anything while the preview has no GPU address of its own',async()=>{
    previewGpuUrl('preview','')
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true)
    await tick()
    expect(mock.comfyStart).not.toHaveBeenCalled()
    expect((await getPreviewVideos('preview'))?.error).toContain('deste projeto')
  })
  it('requires approval and explicit cost consent, then sends exact cuts, uses the selected frame and delivers a muted synchronized edit just once',async()=>{
    mock.p.approvedRevision=null
    await expect(preparePreviewVideos('preview',1)).rejects.toThrow(/Aprove/)
    mock.p.approvedRevision=1
    const prepared=await preparePreviewVideos('preview',1)
    expect(prepared.status).toBe('prepared')
    expect(mock.comfyStart).not.toHaveBeenCalled();expect(mock.flowCreate).not.toHaveBeenCalled()
    await expect(controlPreviewVideos('preview',1,'start',false)).rejects.toThrow(/Autorize/)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(mock.ffmpeg).toHaveBeenCalledWith(expect.arrayContaining(['-ss','0.000000','-t','6.000000']))
    expect(mock.comfyStart).toHaveBeenCalledWith(expect.objectContaining({projectId:null,queueSizeLimit:3,reuseExistingOutputs:false,scenes:[expect.objectContaining({refId:'cantor',imagePath:mock.p.scenes[0].images[0].path,duration:7,prompt:expect.stringMatching(/mouth|lip|jaw/i)})]}))
    expect(mock.flowStart).not.toHaveBeenCalled()
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo};comfy.batch.status='done'
    await tick()
    expect(mock.flowCreate).toHaveBeenCalledWith(expect.objectContaining({mode:'image_then_animate',concurrency:3,projectId:'flow-preview',flowProjectId:'remote-preview'}))
    expect(mock.flowAdd).toHaveBeenCalledWith('flow-videos',expect.objectContaining({useApprovedImageId:'ref-approved',settings:expect.objectContaining({videoModel:'Veo 3.1 - Lite [Lower Priority]',durationSec:4}),refOverrides:expect.objectContaining({editorReferenceLock:true,includeIds:[],editorStartFrameSnapshot:expect.objectContaining({id:'ref-approved',localPath:mock.p.scenes[1].images[0].path})})}))
    expect(mock.flowStart).toHaveBeenCalledTimes(1)
    flow.scenes[0].status='completed';flow.scenes[0].selectedVideoAssetId='v';flow.scenes[0].assets=[{id:'v',kind:'animated_video',isMock:false,filePath:sourceVideo}];flow.status='completed'
    await tick()
    const final=await getPreviewVideos('preview')
    expect(final).toMatchObject({status:'complete',delivered:true,editorProjectId:'editor-preview'})
    // Deliberately do not link the music project: other engines must retain their existing editor destination.
    expect(mock.editorCreate).toHaveBeenCalledWith(expect.objectContaining({channelId:'channel'}))
    expect(mock.editorCreate.mock.calls[0][0]).not.toHaveProperty('musicProjectId')
    const clips=editor.timeline.clips
    expect(clips.find((c:any)=>c.id==='cantor')).toMatchObject({start:0,inPoint:0,outPoint:6,muted:true,volume:0})
    expect(clips.find((c:any)=>c.id==='plateia')).toMatchObject({start:6,inPoint:0,outPoint:4,muted:true,volume:0})
    expect(clips.find((c:any)=>c.id==='master')).toMatchObject({start:0,outPoint:10,muted:false,volume:1})
    expect(clips.find((c:any)=>c.role==='text')).toMatchObject({start:1,outPoint:2,text:{title:'Verso'}})
    await getPreviewVideos('preview');await tick()
    // Uma gravação por cena concluída, nenhuma depois da entrega.
    expect(mock.editorUpdate).toHaveBeenCalledTimes(2)
    expect(mock.editorCreate).toHaveBeenCalledTimes(1)
    expect(mock.comfyStart).toHaveBeenCalledTimes(1)
  })
  it('põe cada cena no Editor assim que fica pronta e respeita o que o usuário já editou ou apagou',async()=>{
    const events:string[]=[];onPreviewDelivered(e=>events.push(e.projectId))
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(mock.editorCreate).not.toHaveBeenCalled()
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo};comfy.batch.status='done'
    await tick()
    const partial=await getPreviewVideos('preview')
    expect(partial).toMatchObject({status:'running',editorProjectId:'editor-preview',editorSceneIds:['cantor'],delivered:false})
    expect(editor.timeline.clips.map((c:any)=>c.id)).toEqual(expect.arrayContaining(['master','cantor']))
    expect(editor.timeline.clips.some((c:any)=>c.id==='plateia')).toBe(false)
    // O usuário apaga a cena entregue e ocupa o lugar da que ainda vai chegar.
    const master=editor.timeline.clips.find((c:any)=>c.id==='master')
    const mine={...master,id:'meu-clipe',trackId:'audience',start:7,inPoint:0,outPoint:2}
    editor={...editor,hasManualEdits:true,timeline:{...editor.timeline,clips:[master,mine]}}
    flow.scenes[0].status='completed';flow.scenes[0].selectedVideoAssetId='v';flow.scenes[0].assets=[{id:'v',kind:'animated_video',isMock:false,filePath:sourceVideo}];flow.status='completed'
    await tick()
    expect(await getPreviewVideos('preview')).toMatchObject({status:'complete',delivered:true})
    const clips=editor.timeline.clips
    expect(clips.find((c:any)=>c.id==='meu-clipe')).toEqual(mine)
    expect(clips.some((c:any)=>c.id==='cantor')).toBe(false)
    expect(clips.find((c:any)=>c.id==='plateia')).toMatchObject({start:6,trackId:'audience-novas'})
    expect(mock.editorRecord).toHaveBeenLastCalledWith('editor-preview',expect.anything(),{preserveExistingOriginal:false,resetManualEdits:false})
    expect(editor.original.clips.map((c:any)=>c.id)).toEqual(expect.arrayContaining(['cantor','plateia']))
    // O salvamento real normaliza a timeline: nenhuma faixa nova nem clipe pode sumir nele.
    const saved=normalizeTimeline(editor.timeline,'16:9')
    expect(saved.clips.map(c=>[c.id,c.trackId])).toEqual(clips.map((c:any)=>[c.id,c.trackId]))
    expect(events).toEqual(['editor-preview','editor-preview'])
  })
  it('libera um vídeo incerto só com clique confirmado e sem reenviar nada',async()=>{
    mock.p.scenes=[mock.p.scenes[1]];Object.assign(mock.p.scenes[0],{start:0,end:4});mock.p.duration=4
    await preparePreviewVideos('preview',1);await controlPreviewVideos('preview',1,'start',true);await tick()
    flow.scenes[0].jobs=[{reconciliationRequired:true,status:'reconciliation_required'}];flow.scenes[0].status='paused';flow.status='paused'
    await tick()
    expect(await getPreviewVideos('preview')).toMatchObject({status:'uncertain'})
    await expect(controlPreviewVideos('preview',1,'release',false)).rejects.toThrow(/conferiu/)
    const sent=mock.flowStart.mock.calls.length
    const state=await controlPreviewVideos('preview',1,'release',true)
    expect(mock.flowAck).toHaveBeenCalledWith('flow-scene-0')
    expect(state).toMatchObject({status:'paused',scenes:[{status:'failed'}]});expect(state.batch).toBeUndefined()
    expect(mock.flowStart).toHaveBeenCalledTimes(sent)
    await controlPreviewVideos('preview',1,'retry',true);await tick()
    expect(mock.flowStart).toHaveBeenCalledTimes(sent+1)
  })
  it('libera também o lote que nunca chegou a confirmar o ID',async()=>{
    await preparePreviewVideos('preview',1)
    const file=path.join(mock.root,'video-production','state.json'),raw=JSON.parse(fs.readFileSync(file,'utf8'))
    fs.writeFileSync(file,JSON.stringify({...raw,status:'uncertain',batch:{engine:'comfy',token:'t',sceneIds:['cantor'],location:'perdido'}}))
    const state=await controlPreviewVideos('preview',1,'release',true)
    expect(state.batch).toBeUndefined();expect(state.status).toBe('paused')
    expect(state.scenes.map(s=>s.status)).toEqual(['failed','waiting'])
    expect(mock.comfyStart).not.toHaveBeenCalled()
  })
  it('uma falha no Editor não pausa a geração em andamento',async()=>{
    mock.p.scenes[1]={...mock.p.scenes[1],track:'band',engine:'comfy'}
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    mock.importMedia.mockResolvedValueOnce({errors:['disco cheio'],assets:[]})
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo}
    await tick();await tick()
    const state=await getPreviewVideos('preview')
    expect(state).toMatchObject({status:'running',editorError:expect.stringMatching(/disco cheio/)})
    expect(mock.importMedia).toHaveBeenCalledTimes(1)
    expect(mock.comfyPause).not.toHaveBeenCalled()
    comfy.jobs[1]={...comfy.jobs[1],status:'done',outputPath:sourceVideo};comfy.batch.status='done'
    await tick()
    const done=await getPreviewVideos('preview')
    expect(done).toMatchObject({status:'complete',delivered:true});expect(done?.editorError).toBeUndefined()
  })
  it('routes legacy band scenes only through ComfyUI, including cuts longer than the Flow limit',async()=>{
    mock.p.scenes=[{...mock.p.scenes[1],track:'band',title:'Baterista',start:0,end:10}]
    const prepared=await preparePreviewVideos('preview',1)
    expect(prepared.scenes[0]).toMatchObject({track:'band',engine:'comfy',start:0,end:10,status:'waiting'})
    const stateFile=path.join(mock.root,'video-production','state.json')
    fs.writeFileSync(stateFile,JSON.stringify({...prepared,scenes:prepared.scenes.map(s=>({...s,engine:'flow'}))}))
    expect((await getPreviewVideos('preview'))!.scenes[0].engine).toBe('comfy')
    expect((await preparePreviewVideos('preview',1)).scenes[0].engine).toBe('comfy')
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(mock.comfyStart).toHaveBeenCalledWith(expect.objectContaining({scenes:[expect.objectContaining({refId:'plateia',duration:expect.any(Number)})]}))
    expect(mock.flowCreate).not.toHaveBeenCalled()
    expect(mock.flowStart).not.toHaveBeenCalled()
    await controlPreviewVideos('preview',1,'pause',false);await tick()
  })
  it('plateia cantando vai ao ComfyUI com o áudio; vídeo pronto pelo motor antigo não é refeito',async()=>{
    mock.p.scenes=[{...mock.p.scenes[1],start:0,end:4,singing:true,videoPrompt:'Slow pan. Pure non-vocal cutaway; no singing, no vocal lip movement.'},{...mock.p.scenes[1],id:'reage',title:'Reage',start:4,end:7,singing:false},{...mock.p.scenes[1],id:'detalhe',title:'Detalhe',track:'broll',start:7,end:10,engine:'comfy'}]
    const plan=await preparePreviewVideos('preview',1)
    expect(plan.scenes.map(s=>s.engine)).toEqual(['comfy','flow','flow'])
    expect(plan.scenes[0].prompt).toContain('sing along together')
    expect(plan.scenes[0].prompt).not.toMatch(/no singing/i)
    const stateFile=path.join(mock.root,'video-production','state.json')
    const video={path:sourceVideo,url:'x',duration:8,width:1,height:1,fps:30}
    fs.writeFileSync(stateFile,JSON.stringify({...plan,scenes:plan.scenes.map((s,i)=>i===2?{...s,engine:'comfy',status:'ready',video}:{...s,engine:'flow'})}))
    const seen=(await getPreviewVideos('preview'))!
    expect(seen.scenes.map(s=>[s.engine,s.status])).toEqual([['comfy','waiting'],['flow','waiting'],['comfy','ready']])
  })
  it('does not initiate a second engine when the approved revision changes during production',async()=>{
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    mock.p.revision=2;mock.p.approvedRevision=null
    await tick()
    const state=await getPreviewVideos('preview')
    expect(state?.status).toBe('paused')
    expect(mock.comfyPause).toHaveBeenCalledWith('comfy-batch')
    expect(mock.flowStart).not.toHaveBeenCalled()
    expect(mock.editorCreate).not.toHaveBeenCalled()
  })
  it('refuses a Flow scene too long for its configured model before spending credits or renting GPUs',async()=>{
    mock.p.scenes=[{...mock.p.scenes[1],start:0,end:10}]
    await expect(preparePreviewVideos('preview',1)).rejects.toThrow(/até 8s/)
    expect(mock.comfyStart).not.toHaveBeenCalled()
    expect(mock.flowStart).not.toHaveBeenCalled()
  })
  it('supports LipSync automatic RunPod mode without manual baseUrl and exposes live ComfyUI progress and job stages',async()=>{
    mock.comfyConfig={workflowPreset:'ltx-2.3-hq-a',durationPadding:1,queueSize:7,workflowMapping:{},baseUrl:'',lipsyncRunpodAutomatic:true,hasRunpodApiKey:true}
    mock.comfyStart.mockImplementation(input=>{
      comfy={
        batch:{id:'comfy-auto',status:'running',lastError:'Buscando GPU automática para este projeto…',createdAt:'2026-12-22T22:00:00.000Z',outputDir:input.outputDir},
        managedRunpod:true,
        jobs:input.scenes.map((s:any)=>({refId:s.refId,status:'pending'})),
      }
      return comfy
    })
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    const provisioning=await getPreviewVideos('preview')
    expect(provisioning?.status).toBe('running')
    expect(provisioning?.comfyProgress).toMatchObject({
      batchId:'comfy-auto',
      managedRunpod:true,
      message:'Buscando GPU automática para este projeto…',
      counts:{pending:1,done:0},
    })
    expect(provisioning?.scenes.find(s=>s.sceneId==='cantor')).toMatchObject({status:'queued',comfyJobStatus:'pending'})
    comfy.batch.lastError=null
    comfy.jobs[0]={...comfy.jobs[0],status:'downloading'}
    await tick()
    const downloading=await getPreviewVideos('preview')
    expect(downloading?.comfyProgress?.message).toBeNull()
    expect(downloading?.scenes.find(s=>s.sceneId==='cantor')).toMatchObject({status:'running',comfyJobStatus:'downloading'})
    await controlPreviewVideos('preview',1,'pause',false);await tick()
  })
  it('fails cleanly without uncertain deadlock when GPU automática lacks RunPod key or startBatch rejects before creating a batch',async()=>{
    mock.comfyConfig={workflowPreset:'ltx-2.3-hq-a',durationPadding:1,queueSize:7,workflowMapping:{},baseUrl:'',lipsyncRunpodAutomatic:true,hasRunpodApiKey:false}
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    const pausedNoKey=await getPreviewVideos('preview')
    expect(pausedNoKey?.status).toBe('paused')
    expect(pausedNoKey?.batch).toBeUndefined()
    expect(pausedNoKey?.error).toMatch(/chave RunPod/i)
    expect(mock.comfyStart).not.toHaveBeenCalled()

    mock.comfyConfig={workflowPreset:'ltx-2.3-hq-a',durationPadding:1,queueSize:7,workflowMapping:{},baseUrl:'',lipsyncRunpodAutomatic:true,hasRunpodApiKey:true}
    mock.comfyStart.mockImplementationOnce(()=>{throw new Error('Armazenamento seguro de senha indisponível neste PC.')})
    await controlPreviewVideos('preview',1,'start',true);await tick()
    const pausedAfterReject=await getPreviewVideos('preview')
    expect(pausedAfterReject?.status).toBe('paused')
    expect(pausedAfterReject?.batch).toBeUndefined()
    expect(pausedAfterReject?.error).toMatch(/Armazenamento seguro/i)
  })
  it('salva uma cópia de cada vídeo pronto na pasta do projeto, sem sobrescrever nem tocar na pasta lipsync',async()=>{
    mock.sourceFolder=path.join(mock.root,'minha-pasta')
    const copies=path.join(mock.sourceFolder,'previa')
    fs.mkdirSync(copies,{recursive:true});fs.writeFileSync(path.join(copies,'1.mp4'),'antigo')
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo};comfy.batch.status='done'
    await tick()
    expect(fs.readdirSync(copies).sort()).toEqual(['1 1.mp4','1.mp4'])
    expect(fs.readFileSync(path.join(copies,'1.mp4'),'utf8')).toBe('antigo')
    expect(fs.existsSync(path.join(mock.sourceFolder,'lipsync'))).toBe(false)
    await controlPreviewVideos('preview',1,'pause',false)
  })
  it('não cria a pasta vinculada quando ela sumiu e segue a produção',async()=>{
    mock.sourceFolder=path.join(mock.root,'sumiu')
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo};comfy.batch.status='done'
    await tick()
    expect((await getPreviewVideos('preview'))?.scenes[0].status).toBe('ready')
    expect(fs.existsSync(mock.sourceFolder)).toBe(false)
    await controlPreviewVideos('preview',1,'pause',false)
  })
  it('estado zerado por uma queda: reconhece o que já foi gerado e não manda gerar de novo',async()=>{
    const videos=path.join(mock.root,'video-production','revision-1','videos')
    fs.mkdirSync(videos,{recursive:true})
    const done=path.join(videos,'1-anterior.mp4');fs.writeFileSync(done,'video')
    fs.writeFileSync(path.join(mock.root,'video-production','state.json'),Buffer.alloc(64))
    const state=await getPreviewVideos('preview')
    expect(state?.scenes.map(s=>s.status)).toEqual(['ready','waiting'])
    expect(state?.scenes[0].video?.path).toBe(done)
    expect(fs.readdirSync(path.join(mock.root,'video-production','history'))).toEqual([expect.stringMatching(/corrompido/)])
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(mock.comfyStart).not.toHaveBeenCalled()
    expect(mock.flowStart).toHaveBeenCalledTimes(1)
    await controlPreviewVideos('preview',1,'pause',false)
  })
  it('estado perdido com lote na fila: reata o lote e importa o que o ComfyUI já entregou',async()=>{
    const dir=path.join(mock.root,'video-production','revision-1','comfy-antigo','lipsync')
    comfy={batch:{id:'lote-antigo',status:'running',outputDir:dir},jobs:[{refId:'cantor',status:'done',outputPath:sourceVideo}]}
    const state=await preparePreviewVideos('preview',1)
    expect(state.scenes[0].status).toBe('ready')
    comfy={batch:{id:'lote-antigo',status:'running',outputDir:dir},jobs:[{refId:'cantor',status:'pending'}]}
    fs.rmSync(path.join(mock.root,'video-production'),{recursive:true,force:true})
    const pending=await getPreviewVideos('preview')
    expect(pending?.batch).toMatchObject({engine:'comfy',id:'lote-antigo',sceneIds:['cantor']})
    expect(mock.comfyPause).toHaveBeenCalledWith('lote-antigo')
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(mock.comfyResume).toHaveBeenCalledWith('lote-antigo')
    expect(mock.comfyStart).not.toHaveBeenCalled()
    await controlPreviewVideos('preview',1,'pause',false)
  })
})
