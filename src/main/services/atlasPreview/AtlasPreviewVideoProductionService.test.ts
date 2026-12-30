import { createHash } from 'node:crypto'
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
  comfyStart:vi.fn(),comfyView:vi.fn(),comfyPause:vi.fn(),comfyResume:vi.fn(),comfySwitch:vi.fn(),comfyRefresh:vi.fn(),comfyCancel:vi.fn(),comfyList:vi.fn(),comfyRequeue:vi.fn(),
  flowCreate:vi.fn(),flowAdd:vi.fn(),flowStart:vi.fn(),flowPause:vi.fn(),flowResume:vi.fn(),flowCancel:vi.fn(),flowGet:vi.fn(),flowAck:vi.fn(),register:vi.fn(),
  checkOwner:vi.fn(),ffmpeg:vi.fn(),probe:vi.fn(),importMedia:vi.fn(),editorCreate:vi.fn(),editorGet:vi.fn(),editorList:vi.fn(),editorUpdate:vi.fn(),editorRecord:vi.fn(),editorOriginal:vi.fn(),
  capabilities:vi.fn(),ensureFlow:vi.fn(),podSetup:vi.fn(),podCleanup:vi.fn(),
}))
vi.mock('./AtlasPreviewService',()=>({getPreviewProjectDir:()=>mock.root,readPreviewPlan:()=>structuredClone(mock.p),ensurePreviewVideoFlow:mock.ensureFlow}))
vi.mock('../security/ownerStationGate',()=>({ownerStationGate:{assertAllowed:mock.checkOwner}}))
vi.mock('../comfy',()=>({comfyQueueService:{startBatch:mock.comfyStart,view:mock.comfyView,pause:mock.comfyPause,resume:mock.comfyResume,useCurrentServer:mock.comfySwitch,refreshServer:mock.comfyRefresh,cancel:mock.comfyCancel,listViews:mock.comfyList,requeueJobToEnd:mock.comfyRequeue}}))
vi.mock('../comfy/comfyStore',()=>({sqliteComfyStore:{getConfig:()=>({...mock.comfyConfig}),getWorkflow:()=>({}),getBatchSetup:mock.podSetup,readManualPodCleanup:mock.podCleanup}}))
vi.mock('../flow/video/FlowVideoQueueService',()=>({flowVideoQueueService:{
  getActiveProviderId:()=> 'flowpilot',getActiveProvider:()=>({isMock:false,capabilitiesForDispatch:mock.capabilities}),
  createBatch:mock.flowCreate,addScene:mock.flowAdd,startBatch:mock.flowStart,pauseBatch:mock.flowPause,resumeBatch:mock.flowResume,cancelPendingOrActive:mock.flowCancel,acknowledgeSceneReconciliation:mock.flowAck,
}}))
vi.mock('../../repositories/flowVideoRepository',()=>({flowVideoRepository:{getBatch:mock.flowGet}}))
vi.mock('../../repositories/flowImagesRegistry',()=>({flowImagesRegistry:{registerImage:mock.register}}))
vi.mock('../audio/ffmpeg',()=>({runFfmpeg:mock.ffmpeg}))
vi.mock('../editor/editorMedia',()=>({probeEditorMedia:mock.probe,importEditorMedia:mock.importMedia}))
vi.mock('../../repositories/editorRepository',()=>({editorRepository:{createProject:mock.editorCreate,getProject:mock.editorGet,listProjects:mock.editorList,updateProject:mock.editorUpdate,recordAiAssembledTimeline:mock.editorRecord,getAiOriginalTimeline:mock.editorOriginal}}))
vi.mock('../media/localImageUrl',()=>({toAtlasMediaUrl:(f:string)=>'atlas-media://'+f}))
import { getPreviewVideos,preparePreviewVideos,controlPreviewVideos,onPreviewDelivered,withPreviewVideoActivity } from './AtlasPreviewVideoProductionService'
import { DEFAULT_VIDEO_GENERATION_SETTINGS, GOOGLE_FLOW_FALLBACK_VIDEO_MODELS } from '../../../shared/flowVideo'
import { canRequeueComfyScene, isPreviewComfyRunning, planPreviewVideos } from '../../../shared/atlasPreview/videoProduction'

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
  comfy=null;flow=null;editor=null
  mock.podSetup.mockReturnValue(null);mock.podCleanup.mockReturnValue([])
  mock.checkOwner.mockResolvedValue(undefined)
  mock.ensureFlow.mockReturnValue({id:'frames',projectId:'flow-preview',flowProjectId:'remote-preview',defaultSettings:{videoModel:'Veo 3.1 - Lite [Lower Priority]'}})
  mock.ffmpeg.mockImplementation(async(args:string[])=>fs.writeFileSync(args.at(-1)!,'wav'))
  mock.probe.mockResolvedValue({kind:'video',duration:8,width:1600,height:896,fps:30})
  mock.comfyStart.mockImplementation(input=>{
    comfy={batch:{id:'comfy-batch',status:'running',outputDir:input.outputDir},jobs:input.scenes.map((s:any)=>({refId:s.refId,audioPath:s.audioPath,status:'pending'}))}
    return comfy
  })
  mock.comfyRequeue.mockImplementation((_batchId:string,scene:any)=>{
    if(!comfy||comfy.batch.status!=='running')throw new Error('O ComfyUI não está mais rodando este lote.')
    const existing=comfy.jobs.find((j:any)=>j.refId===scene.refId)
    if(existing){existing.status='pending';existing.outputPath=null;existing.audioPath=scene.audioPath}
    else comfy.jobs.push({refId:scene.refId,audioPath:scene.audioPath,status:'pending'})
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
  it('acompanha o encerramento da GPU enquanto só faltam cenas do Flow',async()=>{
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    comfy.batch.lastError='GPU: clipe concluído. O Pod será desligado e apagado em 1 minuto.'
    mock.podSetup.mockReturnValue({baseUrl:'https://pod-8188.proxy.runpod.net'})
    mock.podCleanup.mockReturnValue([{batchId:'comfy-batch',attempts:0}])
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo};comfy.batch.status='done'
    await tick()
    expect(await getPreviewVideos('preview')).toMatchObject({batch:{engine:'flow'},comfyGpu:{off:false,message:'A GPU desliga em 1 minuto.'}})
    // A RunPod não confirmou: o aviso do encerramento aparece como está.
    comfy.batch.lastError='Atenção: o Pod continua ligado e cobrando.'
    mock.podCleanup.mockReturnValue([{batchId:'comfy-batch',attempts:1}])
    expect((await getPreviewVideos('preview'))?.comfyGpu).toEqual({off:false,message:'Atenção: o Pod continua ligado e cobrando.'})
    comfy.batch.lastError='GPU desligada e apagada na RunPod.'
    mock.podCleanup.mockReturnValue([])
    mock.podSetup.mockReturnValue({baseUrl:'https://pod-8188.proxy.runpod.net',podReleased:true})
    expect((await getPreviewVideos('preview'))?.comfyGpu).toEqual({off:true})
    // GPU automática: o endereço do lote é apagado quando o encerramento é confirmado.
    mock.podSetup.mockReturnValue({baseUrl:'',managedRunpod:{preset:'ltx-2.3-hq-a'}})
    expect((await getPreviewVideos('preview'))?.comfyGpu).toEqual({off:true})
    await controlPreviewVideos('preview',1,'pause',false)
  })
  it('recupera automaticamente state.json zerado por queda usando a cópia .bak',async()=>{
    await preparePreviewVideos('preview',1)
    const stateFile=path.join(mock.root,'video-production','state.json')
    fs.writeFileSync(stateFile,Buffer.alloc(147_320,0))
    const recovered=await getPreviewVideos('preview')
    expect(recovered?.previewId).toBe('preview')
    expect(recovered?.scenes).toHaveLength(2)
    expect(JSON.parse(fs.readFileSync(stateFile,'utf8')).previewId).toBe('preview')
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
  it('outro clipe pausado no ComfyUI não impede este de gerar',async()=>{
    mock.comfyList.mockReturnValue([{batch:{id:'outro',projectId:null,status:'paused',outputDir:'/outro'},jobs:[]}])
    await preparePreviewVideos('preview',1);await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(mock.comfyRefresh).toHaveBeenCalled()
    expect(mock.comfyStart).toHaveBeenCalledTimes(1)
    await controlPreviewVideos('preview',1,'pause',false);await tick()
  })
  /** LipSync pronto e só cenas do Flow na espera, com o lote de imagens usando `settings`. */
  const onlyFlowLeft=async(settings:object)=>{
    const frames=(patch:object)=>mock.ensureFlow.mockReturnValue({id:'frames',projectId:'flow-preview',flowProjectId:'remote-preview',defaultSettings:{videoModel:'Veo 3.1 - Lite [Lower Priority]',...patch}})
    frames(settings)
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo};comfy.batch.status='done'
    return frames
  }
  it('trocar o modelo de imagem durante a produção não barra as cenas do Flow',async()=>{
    const frames=await onlyFlowLeft({imageModel:'Nano Banana 2.1'})
    frames({imageModel:'Nano Banana 3'})
    await tick();await tick()
    const state=await getPreviewVideos('preview')
    expect(state?.error).toBeUndefined()
    expect(mock.flowStart).toHaveBeenCalledTimes(1)
    await controlPreviewVideos('preview',1,'pause',false);await tick()
  })
  it('plano travado por configuração antiga do Flow volta com Continuar, sem refazer o LipSync nem trocar o projeto do Editor',async()=>{
    await onlyFlowLeft({imageModel:'Nano Banana 2.1'})
    const file=path.join(mock.root,'video-production','state.json')
    fs.writeFileSync(file,JSON.stringify({...JSON.parse(fs.readFileSync(file,'utf8')),flowSettingsKey:'chave-antiga'}))
    await tick();await tick()
    const stuck=await getPreviewVideos('preview')
    expect(stuck).toMatchObject({status:'paused',error:expect.stringMatching(/Flow mudou.*"Continuar"/)})
    expect(mock.flowStart).not.toHaveBeenCalled()
    await controlPreviewVideos('preview',1,'start',true);await tick()
    const state=await getPreviewVideos('preview')
    expect(state?.error).toBeUndefined()
    expect(state).toMatchObject({deliveryNumber:stuck!.deliveryNumber,editorProjectId:stuck!.editorProjectId})
    expect(state?.scenes.find(s=>s.sceneId==='cantor')?.status).toBe('ready')
    expect(mock.comfyStart).toHaveBeenCalledTimes(1)
    expect(mock.flowStart).toHaveBeenCalledTimes(1)
    await controlPreviewVideos('preview',1,'pause',false);await tick()
  })
  it('plano salvo com o modelo de imagem na chave não refaz vídeo pronto do Flow ao atualizar',async()=>{
    const settings={imageModel:'Nano Banana 2.1',videoModel:'Veo 3.1 - Lite [Lower Priority]'}
    mock.ensureFlow.mockReturnValue({id:'frames',projectId:'flow-preview',defaultSettings:settings})
    const plan=await preparePreviewVideos('preview',1)
    const sha=(...parts:string[])=>parts.reduce((h,x)=>h.update(x),createHash('sha256')).digest('hex')
    const oldKey=sha(JSON.stringify([{...DEFAULT_VIDEO_GENERATION_SETTINGS,...settings},'flowpilot']))
    const base=planPreviewVideos(mock.p,plan.comfyPreset).scenes.find(s=>s.sceneId==='plateia')!
    const video={path:sourceVideo,url:'u',duration:8,width:1600,height:896,fps:30}
    fs.writeFileSync(path.join(mock.root,'video-production','state.json'),JSON.stringify({...plan,flowSettingsKey:oldKey,scenes:plan.scenes.map(s=>s.sceneId==='plateia'?{...s,status:'ready',video,fingerprint:sha(base.fingerprint,oldKey)}:s)}))
    const same=await preparePreviewVideos('preview',1)
    expect(same.deliveryNumber).toBe(plan.deliveryNumber)
    expect(same.scenes.find(s=>s.sceneId==='plateia')?.status).toBe('ready')
    mock.p.revision=mock.p.approvedRevision=2
    expect((await preparePreviewVideos('preview',2)).scenes.find(s=>s.sceneId==='plateia')?.status).toBe('ready')
  })
  it('Continuar gera o que falta com o modelo de LipSync escolhido agora e mantém o que já está pronto',async()=>{
    mock.p.scenes.splice(1,0,{...mock.p.scenes[0],id:'pronta',title:'pronta',start:6,end:7});mock.p.scenes[2].start=7
    const plan=await preparePreviewVideos('preview',1)
    const video={path:sourceVideo,url:'u',duration:8,width:1600,height:896,fps:30}
    fs.writeFileSync(path.join(mock.root,'video-production','state.json'),JSON.stringify({...plan,scenes:plan.scenes.map(s=>s.sceneId==='pronta'?{...s,status:'ready',video}:s)}))
    mock.comfyConfig={...mock.comfyConfig,workflowPreset:'ltx-2.3'}
    await controlPreviewVideos('preview',1,'start',true);await tick()
    const state=await getPreviewVideos('preview')
    expect(state?.error).toBeUndefined()
    expect(state?.comfyPreset).toBe('ltx-2.3')
    expect(mock.comfyStart.mock.calls[0][0].scenes.map((s:any)=>s.refId)).toEqual(['cantor'])
    expect(state?.scenes.find(s=>s.sceneId==='pronta')?.status).toBe('ready')
    await controlPreviewVideos('preview',1,'pause',false);await tick()
  })
  it('usa o modelo de vídeo escolhido na etapa Vídeos e avisa quando o Flow não o oferece',async()=>{
    mock.p.scenes=[{...mock.p.scenes[1],start:0,end:10}]
    mock.capabilities.mockResolvedValue({connected:true,authenticated:true,imageToVideo:{supported:true,models:[{id:'Veo 3.1 - Lite [Lower Priority]',durations:[4,6,8]},{id:'Veo 3.1 - Fast',durations:[4,6,8]}]}})
    await preparePreviewVideos('preview',1)
    mock.p.videoModel='Modelo antigo'
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(await getPreviewVideos('preview')).toMatchObject({status:'paused',error:expect.stringMatching(/"Modelo antigo".*Escolha outro modelo/)})
    expect(mock.flowCreate).not.toHaveBeenCalled()
    mock.p.videoModel='Veo 3.1 - Fast'
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(mock.flowAdd).toHaveBeenCalledWith('flow-videos',expect.objectContaining({settings:expect.objectContaining({videoModel:'Veo 3.1 - Fast'})}))
    await controlPreviewVideos('preview',1,'pause',false);await tick()
  })
  it('Continuar usa a placa escolhida agora; se a troca for recusada, segue pausado',async()=>{
    await preparePreviewVideos('preview',1);await controlPreviewVideos('preview',1,'start',true);await tick()
    await controlPreviewVideos('preview',1,'pause',false)
    mock.comfySwitch.mockRejectedValueOnce(new Error('A placa antiga ainda está gerando'))
    await expect(controlPreviewVideos('preview',1,'start',true)).rejects.toThrow('A placa antiga ainda está gerando')
    expect(mock.comfyResume).not.toHaveBeenCalled()
    expect((await getPreviewVideos('preview'))?.status).toBe('paused')
    await controlPreviewVideos('preview',1,'start',true)
    expect(mock.comfySwitch).toHaveBeenLastCalledWith('comfy-batch')
    expect(mock.comfyResume).toHaveBeenCalledWith('comfy-batch')
    await controlPreviewVideos('preview',1,'pause',false);await tick()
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
  it('texto reescrito pelo Atlas não refaz vídeo pronto; cena mudada pelo usuário e cena ainda não enviada usam o novo',async()=>{
    const file=path.join(mock.root,'video-production','state.json')
    const former='VOCAL PERFORMANCE PRIORITY: x.\nSlow dolly\nAnimate the exact approved first frame. Preserve every visible identity, wardrobe.'
    const saved=async(patch:object)=>{
      const state=(await preparePreviewVideos('preview',1))!
      Object.assign(state.scenes.find(s=>s.sceneId==='cantor')!,{prompt:former,fingerprint:'antigo',...patch})
      fs.writeFileSync(file,JSON.stringify(state))
    }
    const singer=async(revision:number)=>(await preparePreviewVideos('preview',revision)).scenes.find(s=>s.sceneId==='cantor')!
    await saved({})
    expect((await singer(1)).prompt).not.toContain('Preserve every visible identity')
    await saved({status:'ready',video:{path:sourceVideo,url:'u',duration:8,width:1600,height:896,fps:30}})
    mock.p.revision=mock.p.approvedRevision=2
    expect(await singer(2)).toMatchObject({status:'ready',prompt:former})
    mock.p.revision=mock.p.approvedRevision=3
    expect(await singer(3)).toMatchObject({status:'ready',prompt:former})
    mock.p.revision=mock.p.approvedRevision=4;mock.p.scenes[0].videoPrompt='Fast orbit'
    expect((await singer(4)).status).toBe('waiting')
  })
  it('o texto que causava zoom é trocado nas cenas que falharam e não cobra de novo as prontas',async()=>{
    const file=path.join(mock.root,'video-production','state.json')
    const former='VOCAL PERFORMANCE PRIORITY: x.\nSlow dolly.\nFollow only the camera move described, slowly and smoothly. The face stays large and sharp.\nAnimate the exact approved first frame in one continuous shot: same faces.'
    const save=async(patch:object)=>{
      const state=(await preparePreviewVideos('preview',1))!
      Object.assign(state.scenes.find(s=>s.sceneId==='cantor')!,{prompt:former,fingerprint:'antigo',...patch})
      fs.writeFileSync(file,JSON.stringify(state))
    }
    const singer=async(revision:number)=>(await preparePreviewVideos('preview',revision)).scenes.find(s=>s.sceneId==='cantor')!
    await save({status:'failed'})
    expect((await singer(1)).prompt).toContain('full head, face and shoulders comfortably framed')
    await save({status:'ready',video:{path:sourceVideo,url:'u',duration:8,width:1600,height:896,fps:30}})
    mock.p.revision=mock.p.approvedRevision=2
    expect(await singer(2)).toMatchObject({status:'ready',prompt:former})
    mock.p.revision=mock.p.approvedRevision=3;mock.p.scenes[0].videoPrompt='He turns to the band'
    expect((await singer(3)).status).toBe('waiting')
  })
  it('o texto com câmera parada da 2.0.161 é trocado no que falhou e não cobra de novo as prontas',async()=>{
    const file=path.join(mock.root,'video-production','state.json')
    const former='One continuous take that starts on the supplied opening frame and keeps its composition to the end.\nVOCAL PERFORMANCE PRIORITY: x.\nCamera: steady on a tripod, at the same distance from the singer for the whole take.\nBring the supplied opening frame to life in one continuous take: the same faces.'
    const save=async(patch:object)=>{
      const state=(await preparePreviewVideos('preview',1))!
      Object.assign(state.scenes.find(s=>s.sceneId==='cantor')!,{prompt:former,fingerprint:'antigo',...patch})
      fs.writeFileSync(file,JSON.stringify(state))
    }
    const singer=async(revision:number)=>(await preparePreviewVideos('preview',revision)).scenes.find(s=>s.sceneId==='cantor')!
    await save({status:'failed'})
    expect((await singer(1)).prompt).not.toContain('tripod')
    await save({status:'ready',video:{path:sourceVideo,url:'u',duration:8,width:1600,height:896,fps:30}})
    mock.p.revision=mock.p.approvedRevision=2
    expect(await singer(2)).toMatchObject({status:'ready',prompt:former})
    mock.p.revision=mock.p.approvedRevision=3;mock.p.scenes[0].videoPrompt='He turns to the band'
    expect((await singer(3)).status).toBe('waiting')
  })
  it('o texto orbital da 2.0.162–2.0.176 é trocado no que espera ou falhou e preserva vídeos já prontos',async()=>{
    const file=path.join(mock.root,'video-production','state.json')
    mock.p.scenes[0].videoPrompt='Short arc around the performer as he tilts his chin.'
    const former='One continuous take that starts on the supplied opening frame, filmed by a camera that is always gently moving.\nVOCAL PERFORMANCE PRIORITY: x.\nCamera: a slow arc curves a few degrees from left to right around the singer, the background turning gently behind, always at the same distance from the singer.\nThe supplied opening frame comes to life in one continuous take: the same faces.'
    const save=async(patch:object)=>{
      const state=(await preparePreviewVideos('preview',1))!
      Object.assign(state.scenes.find(s=>s.sceneId==='cantor')!,{prompt:former,fingerprint:'antigo',...patch})
      fs.writeFileSync(file,JSON.stringify(state))
    }
    const singer=async(revision:number)=>(await preparePreviewVideos('preview',revision)).scenes.find(s=>s.sceneId==='cantor')!
    await save({status:'waiting'})
    const upgraded=await singer(1)
    expect(upgraded.prompt).not.toContain('filmed by a camera that is always gently moving.')
    expect(upgraded.prompt).not.toMatch(/\barc\b|orbit|turning gently behind/i)
    expect(upgraded.prompt).toContain('He tilts his chin.')
    await save({status:'ready',video:{path:sourceVideo,url:'u',duration:8,width:1600,height:896,fps:30}})
    mock.p.revision=mock.p.approvedRevision=2
    expect(await singer(2)).toMatchObject({status:'ready',prompt:former})
    mock.p.revision=mock.p.approvedRevision=3;mock.p.scenes[0].videoPrompt='He leans forward calmly'
    expect((await singer(3)).status).toBe('waiting')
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
  /** Uma cena de B-roll de 10 s: o Flow faz 8 s e o resultado `duration` volta pronto. */
  const longBroll=async(duration:number)=>{
    mock.p.scenes=[{...mock.p.scenes[1],start:0,end:10}]
    mock.probe.mockImplementation(async(file:string)=>({kind:'video',duration:file===sourceVideo?duration:10.1,width:1920,height:1080,fps:24}))
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    flow.scenes[0].status='completed';flow.scenes[0].selectedVideoAssetId='v';flow.scenes[0].assets=[{id:'v',kind:'animated_video',isMock:false,filePath:sourceVideo}];flow.status='completed'
    await tick()
    return (await getPreviewVideos('preview'))!
  }
  it('cena do Flow maior que o limite do modelo gera o máximo e estica o vídeo até o fim da cena',async()=>{
    const state=await longBroll(8)
    expect(mock.flowAdd).toHaveBeenCalledWith('flow-videos',expect.objectContaining({settings:expect.objectContaining({durationSec:8})}))
    const stretch=mock.ffmpeg.mock.calls.map(c=>c[0] as string[]).find(a=>a.includes(sourceVideo))!
    expect(stretch.join(' ')).toMatch(/setpts=1\.2\d+\*PTS/)
    expect(state).toMatchObject({status:'complete',delivered:true})
    expect(state.scenes[0]).toMatchObject({status:'ready',video:{duration:10.1}})
    expect(editor.timeline.clips.find((c:any)=>c.id==='plateia')).toMatchObject({start:0,outPoint:10})
  })
  it('vídeo que o Flow entregou menor do que foi pedido continua sendo recusado, sem esticar',async()=>{
    const state=await longBroll(4)
    expect(state.scenes[0]).toMatchObject({status:'failed',error:expect.stringMatching(/curto demais/)})
    expect(mock.ffmpeg.mock.calls.some(c=>(c[0] as string[]).includes(sourceVideo))).toBe(false)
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
  it('recoloca uma cena de LipSync no final da fila enquanto o ComfyUI roda, guarda a versão anterior e atualiza o clipe no Editor',async()=>{
    const secondVideo=path.join(mock.root,'render-v2.mp4')
    fs.writeFileSync(secondVideo,'fixture-v2')
    mock.p.scenes=[
      mock.p.scenes[0],
      {...mock.p.scenes[0],id:'cantor2',title:'Cantor 2',start:6,end:10},
    ]
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    // Primeira cena pronta e já entregue ao Editor; a segunda ainda está no ComfyUI.
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo}
    comfy.jobs[1]={...comfy.jobs[1],status:'queued'}
    await tick()
    const mid=await getPreviewVideos('preview')
    expect(isPreviewComfyRunning(mid,1)).toBe(true)
    expect(canRequeueComfyScene(mid,1,'cantor')).toBe(true)
    expect(canRequeueComfyScene(mid,1,'cantor2')).toBe(false)
    expect(mid?.editorSceneIds).toEqual(['cantor'])
    const firstAssetId=editor.timeline.clips.find((c:any)=>c.id==='cantor')?.assetId
    const firstVideoPath=mid?.scenes.find(s=>s.sceneId==='cantor')?.video?.path

    await expect(controlPreviewVideos('preview',1,'requeue',false,'cantor')).rejects.toThrow(/Autorize/)
    const requeued=await controlPreviewVideos('preview',1,'requeue',true,'cantor')
    expect(mock.comfyRequeue).toHaveBeenCalledTimes(1)
    expect(mock.comfyStart).toHaveBeenCalledTimes(1)
    expect(mock.comfyResume).not.toHaveBeenCalled()
    expect(requeued.scenes.find(s=>s.sceneId==='cantor')).toMatchObject({status:'queued',comfyJobStatus:'pending'})
    expect(canRequeueComfyScene(requeued,1,'cantor')).toBe(false)

    // Cena 2 termina, depois o novo take da cena 1 termina e atualiza o mesmo projeto do Editor.
    comfy.jobs[1]={...comfy.jobs[1],status:'done',outputPath:sourceVideo}
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:secondVideo}
    comfy.batch.status='done'
    await tick()
    const done=await getPreviewVideos('preview')
    expect(done).toMatchObject({status:'complete',delivered:true,editorProjectId:'editor-preview'})
    const updatedScene=done?.scenes.find(s=>s.sceneId==='cantor')
    expect(updatedScene?.video?.path).not.toBe(firstVideoPath)
    expect(updatedScene?.previousVideos?.map(v=>v.path)).toContain(firstVideoPath)
    expect(mock.editorCreate).toHaveBeenCalledTimes(1)
    const updatedClip=editor.timeline.clips.find((c:any)=>c.id==='cantor')
    expect(updatedClip?.assetId).not.toBe(firstAssetId)
    expect(done?.editorReplaceSceneIds).toBeUndefined()
  })
  it('só permite reenviar LipSync para o final da fila enquanto o ComfyUI estiver rodando (recusa pausado, encerrado ou na etapa Flow)',async()=>{
    await preparePreviewVideos('preview',1)
    await expect(controlPreviewVideos('preview',1,'requeue',true,'cantor')).rejects.toThrow(/enquanto o ComfyUI estiver rodando/)
    expect(mock.comfyStart).not.toHaveBeenCalled()

    await controlPreviewVideos('preview',1,'start',true);await tick()
    // Cena do ComfyUI termina e produção passa para o Flow: ComfyUI não está mais rodando.
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo}
    comfy.batch.status='done'
    await tick()
    const inFlow=await getPreviewVideos('preview')
    expect(inFlow?.batch?.engine).toBe('flow')
    expect(isPreviewComfyRunning(inFlow,1)).toBe(false)
    expect(canRequeueComfyScene(inFlow,1,'cantor')).toBe(false)
    await expect(controlPreviewVideos('preview',1,'requeue',true,'cantor')).rejects.toThrow(/enquanto o ComfyUI estiver rodando/)
    expect(mock.comfyStart).toHaveBeenCalledTimes(1)
    expect(mock.comfyRequeue).not.toHaveBeenCalled()
    mock.flowPause.mockImplementation(()=>{flow.status='paused'})
    await controlPreviewVideos('preview',1,'pause',false)
  })
  it('recalcula o prompt limpo em retry e requeue mesmo quando state.json tem prompt em cache com roupa antiga',async()=>{
    mock.p.scenes=[
      {
        ...mock.p.scenes[0],
        motion:[{start:0,end:6,camera:'Slow dolly',action:'Catch him mid-word. He wears the approved lime-green ribbed silk pullover with a small white ceramic brooch.'}],
      },
      {...mock.p.scenes[0],id:'cantor2',title:'Cantor 2',start:6,end:10},
    ]
    const stateFile=path.join(mock.root,'video-production','state.json')
    const poisonedPrompt='One continuous cinema take starting directly on the supplied opening frame.\nAction: Catch him mid-word. He wears the approved lime-green ribbed silk pullover with a small white ceramic brooch.\nCamera: a slow vertical crane rise.'

    // 1. Requeue durante ComfyUI rodando recalcula prompt limpo mesmo sem marcador antigo
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo}
    comfy.jobs[1]={...comfy.jobs[1],status:'queued'}
    await tick()
    const runningState=JSON.parse(fs.readFileSync(stateFile,'utf8'))
    runningState.scenes.find((s:any)=>s.sceneId==='cantor').prompt=poisonedPrompt
    fs.writeFileSync(stateFile,JSON.stringify(runningState))
    await controlPreviewVideos('preview',1,'requeue',true,'cantor')
    expect(mock.comfyRequeue).toHaveBeenCalledWith('comfy-batch',expect.objectContaining({
      refId:'cantor',
      prompt:expect.not.stringMatching(/lime-green|pullover|brooch/i),
    }))
    comfy.jobs[0]={...comfy.jobs[0],status:'done',outputPath:sourceVideo}
    comfy.jobs[1]={...comfy.jobs[1],status:'done',outputPath:sourceVideo}
    comfy.batch.status='done'
    await tick()

    // 2. Retry após término também substitui o prompt envenenado em cache antes de reenviar
    const completedState=JSON.parse(fs.readFileSync(stateFile,'utf8'))
    completedState.scenes.find((s:any)=>s.sceneId==='cantor').prompt=poisonedPrompt
    fs.writeFileSync(stateFile,JSON.stringify(completedState))
    await controlPreviewVideos('preview',1,'retry',true,'cantor');await tick()
    const lastStartArg=mock.comfyStart.mock.calls.at(-1)?.[0]
    expect(lastStartArg.scenes[0].prompt).not.toMatch(/lime-green|pullover|brooch/i)
    expect(lastStartArg.scenes[0].prompt).toContain('Catch him mid-word.')
    await controlPreviewVideos('preview',1,'pause',false)
  })
  it('em conta sem Lower Priority ignora modelos do fallback estático e só aceita modelos descobertos na conta',async()=>{
    mock.p.scenes=[{...mock.p.scenes[1],start:0,end:10}]
    mock.ensureFlow.mockReturnValue({id:'frames',projectId:'flow-preview',flowProjectId:'remote-preview',defaultSettings:{videoModel:null}})
    const nonAdminDiscovered=[
      {id:'Veo 3.1 - Lite',label:'Veo 3.1 - Lite (com áudio)',supportsVideo:true,supportsImageToVideo:true,durations:[4,6,8],discoveredFromProvider:true},
      {id:'Veo 3.1 - Fast',label:'Veo 3.1 - Fast (com áudio)',supportsVideo:true,supportsImageToVideo:true,durations:[8],discoveredFromProvider:true},
    ]
    mock.capabilities.mockResolvedValue({
      connected:true,
      authenticated:true,
      imageToVideo:{
        supported:true,
        discoveredModels:nonAdminDiscovered,
        models:[...nonAdminDiscovered,...GOOGLE_FLOW_FALLBACK_VIDEO_MODELS],
      },
    })
    await preparePreviewVideos('preview',1)

    // Se o clipe veio com Lower Priority salvo, recusa nesta conta em vez de confiar no fallback.
    mock.p.videoModel='Veo 3.1 - Lite [Lower Priority]'
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(await getPreviewVideos('preview')).toMatchObject({status:'paused',error:expect.stringMatching(/Lower Priority.*Escolha outro modelo/)})
    expect(mock.flowCreate).not.toHaveBeenCalled()

    // Quando o usuário marca um modelo real da sua conta, envia exatamente ele.
    mock.p.videoModel='Veo 3.1 - Fast'
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(mock.flowAdd).toHaveBeenCalledWith('flow-videos',expect.objectContaining({
      settings:expect.objectContaining({videoModel:'Veo 3.1 - Fast'}),
    }))
    await controlPreviewVideos('preview',1,'pause',false);await tick()
  })
  it('sem modelo salvo em conta sem Lower Priority nunca cai no Lower Priority do fallback',async()=>{
    mock.p.scenes=[{...mock.p.scenes[1],start:0,end:10}]
    mock.ensureFlow.mockReturnValue({id:'frames',projectId:'flow-preview',flowProjectId:'remote-preview',defaultSettings:{videoModel:null}})
    const nonAdminDiscovered=[
      {id:'Veo 3.1 - Fast',label:'Veo 3.1 - Fast (com áudio)',supportsVideo:true,supportsImageToVideo:true,durations:[8],discoveredFromProvider:true},
    ]
    mock.capabilities.mockResolvedValue({
      connected:true,
      authenticated:true,
      imageToVideo:{
        supported:true,
        discoveredModels:nonAdminDiscovered,
        models:[...nonAdminDiscovered,...GOOGLE_FLOW_FALLBACK_VIDEO_MODELS],
      },
    })
    await preparePreviewVideos('preview',1)
    await controlPreviewVideos('preview',1,'start',true);await tick()
    expect(mock.flowAdd).toHaveBeenCalledWith('flow-videos',expect.objectContaining({
      settings:expect.objectContaining({videoModel:'Veo 3.1 - Fast'}),
    }))
    await controlPreviewVideos('preview',1,'pause',false);await tick()
  })
})
