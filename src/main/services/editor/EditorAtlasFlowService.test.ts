import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorProject } from '../../../shared/editor/types'
import { createEmptyTimeline } from '../../../shared/editor/timelineOps'
import type { ExecutionAuthContext } from '../aiStudio/AtlasToolsExecutor'

const h = vi.hoisted(() => {
  const projects = new Map<string, any>(), editors = new Map<string, any>(), batches = new Map<string, any>(), settings = new Map<string, string>()
  const refs = new Map<string, any[]>()
  return { projects, editors, batches, settings, refs, start:vi.fn(), importAsset:vi.fn(), caps:vi.fn(), createBatch:vi.fn(), updateProject:vi.fn(), download:vi.fn() }
})
vi.mock('../../db/database',()=>({getDb:()=>({
  prepare:(sql:string)=>({
    get:(key:string)=>h.settings.has(key)?{value:h.settings.get(key)}:undefined,
    all:(prefix:string)=>[...h.settings].filter(([k])=>k.startsWith(prefix.slice(0,-1))).map(([key,value])=>({key,value})),
    run:(key:string,value:string)=>h.settings.set(key,value),
  }),persist:()=>undefined,
})}))
vi.mock('../../repositories/editorRepository',()=>({editorRepository:{
  getProject:(id:string)=>h.editors.get(id)??null,
  updateProject:(id:string,patch:any)=>{h.updateProject(id,patch); const p=h.editors.get(id);p.timeline=patch.timeline;return p}
}}))
vi.mock('../../repositories/productionCenterRepository',()=>({readProductionFlowLink:()=>null,canLinkProductionFlow:()=>true,assertProductionFlowCanCreate:()=>undefined}))
vi.mock('../../repositories/projectRepository',()=>({projectRepository:{
  get:(id:string)=>h.projects.get(id)??null,list:()=>[...h.projects.values()]
}}))
vi.mock('../../repositories/flowVideoRepository',()=>({flowVideoRepository:{
  listBatches:(id:string)=>[...h.batches.values()].filter(b=>b.projectId===id),
  getBatch:(id:string)=>h.batches.get(id)??null,
  getScene:(id:string)=>[...h.batches.values()].flatMap(b=>b.scenes).find(s=>s.id===id)??null,
  updateScene:(id:string,patch:any)=>{const scene=[...h.batches.values()].flatMap(b=>b.scenes).find(s=>s.id===id);Object.assign(scene,patch);return scene},
}}))
vi.mock('../../repositories/flowImagesRegistry',()=>({flowImagesRegistry:{
  listProjectImages:(id:string)=>h.refs.get(id)??[],syncProjectImagesIfStale:(id:string)=>h.refs.get(id)??[]
}}))
vi.mock('../../repositories/flowStudioRepository',()=>({flowStudioRepository:{listTags:()=>[]}}))
vi.mock('../aiStudio/productionDossier',()=>({resolveLinkedProductionRun:()=>null,resolveProductionFlowProject:()=>null}))
vi.mock('../creativeRuntime/UniversalAssetBridgeService',()=>({defaultUniversalAssetBridgeService:{importToEditor:h.importAsset}}))
vi.mock('../flow/video/FlowVideoQueueService',()=>({flowVideoQueueService:{
  getCapabilities:h.caps,
  listProjectSummaries:()=>[...h.projects.values()].map(p=>({projectId:p.id,name:p.name})),
  createBatch:h.createBatch,
  importScenes:(id:string,entries:any[])=>{
    const b=h.batches.get(id);b.scenes=entries.map((s,i)=>({...s,id:'scene-'+id+'-'+i,projectId:b.projectId,batchId:id,status:'draft',assets:[],jobs:[],activeJobId:null}));return b
  },
  startBatch:h.start,
  listDownloadTasks:()=>[],
  enqueueProjectDownloads:h.download,
}}))

import { executeEditorAtlasFlowTool, getPendingEditorAtlasFlowPlan, confirmPendingEditorAtlasFlowPlan, flowModelZeroCredit, reconcileEditorAtlasFlow, placeAtlasFlowClip } from './EditorAtlasFlowService'

const auth:ExecutionAuthContext={authVerified:true,authenticatedUserId:'local_default',editorDirectionContext:{editorProjectId:'ed',getAudiovisualFormat:()=>undefined}}
const call=(name:string,input:Record<string,unknown>={})=>executeEditorAtlasFlowTool('atlas_flow_'+name,input,auth)
const makeEditor=()=>({id:'ed',name:'Clipe',musicProjectId:null,channelId:null,aiStudioRunId:null,duration:30,timeline:createEmptyTimeline('16:9')} as EditorProject)
const ref=(id:string,tagKey:string,patch:Record<string,unknown>={})=>({id,projectId:'flow',name:tagKey,tagKey,type:tagKey,localPath:'/refs/'+id+'.png',fileHash:'hash-'+id,exists:true,approvalStatus:'approved',reusable:true,uploadRightsConsented:true,...patch})
const video={id:'Veo Lite',label:'Veo Lite',discoveredFromProvider:true,credits:0,durations:[8],resolutions:['720p'],aspectRatios:['16:9'],supportsReferenceImages:true}
const image={id:'Nano Banana 3',label:'Nano Banana 3',credits:0,discoveredFromProvider:true,aspectRatios:['16:9'],supportsReferenceImages:true}
const group=(m:any)=>({supported:true,models:[m],discoveredModels:[m]})
const sceneInput={mode:'direct_video',sceneContext:'audience',videoPrompt:'Plano da plateia [cenario]',startSec:3,timelineDurationSec:6}
beforeEach(()=>{
  vi.clearAllMocks();h.projects.clear();h.editors.clear();h.batches.clear();h.settings.clear();h.refs.clear()
  h.editors.set('ed',makeEditor())
  h.projects.set('flow',{id:'flow',workspace:'flow',name:'Clipe',flowStatus:'active'})
  h.projects.set('other',{id:'other',workspace:'flow',name:'Outro'})
  h.refs.set('flow',[ref('stage','cenario')]);h.refs.set('other',[ref('other-artist','cantor',{projectId:'other'})])
  h.caps.mockResolvedValue({connected:true,authenticated:true,isMock:true,providerId:'mock',maxReferenceImages:4,image:group(image),directVideo:group(video),imageToVideo:group(video)})
  h.createBatch.mockImplementation((input:any)=>{const b={...input,id:'batch-'+h.batches.size,status:'idle',scenes:[]};h.batches.set(b.id,b);return b})
  h.start.mockImplementation(async (id:string)=>{const b=h.batches.get(id);b.status='running';b.scenes.forEach((s:any)=>s.status='queued');return b})
  h.importAsset.mockResolvedValue({ok:true,assetId:'editor-asset',durationSec:8})
})
describe('Editor ↔ Atlas Flow',()=>{
  it('isola a sessão e exige um vínculo explícito quando não existe evidência do projeto correto',async()=>{
    expect((await executeEditorAtlasFlowTool('atlas_flow_context',{},undefined)).status).toBe('fatal_error')
    expect((await call('context',{editorProjectId:'foreign'})).status).toBe('fatal_error')
    expect((await call('create',{scenes:[sceneInput]})).status).toBe('fatal_error')
    expect((await call('context')).data).toMatchObject({linked:null})
    expect((await call('link',{projectId:'flow'})).status).toBe('ok')
    expect((await call('link',{projectId:'other'})).status).toBe('fatal_error')
    expect((await call('context')).data).toMatchObject({linked:{id:'flow'},references:[{id:'stage'}]})
  })
  it('envia o lote ao serviço da galeria com as referências e não reenvia a mesma solicitação',async()=>{
    await call('link',{projectId:'flow'})
    const first=await call('create',{scenes:[sceneInput]})
    expect(first.status).toBe('ok')
    const batch=[...h.batches.values()][0]
    expect(batch.scenes[0]).toMatchObject({refOverrides:{selectionMode:'exact',includeIds:['stage']},settings:{videoModel:'Veo Lite',maxCreditsPerJob:0,videoDownloadQuality:'original'}})
    expect(h.start).toHaveBeenCalledWith(batch.id,{confirmedPaidRun:true,bulk:true,editorZeroCreditOnly:true})
    const repeat=await call('create',{scenes:[sceneInput]})
    expect(repeat.data).toMatchObject({reused:true})
    expect(h.start).toHaveBeenCalledTimes(1);expect(h.createBatch).toHaveBeenCalledTimes(1)
  })
  it('inclui cenário automaticamente em plateia, sem cantor ou banda; cena independente aceita zero',async()=>{
    await call('link',{projectId:'flow'})
    h.refs.set('flow',[ref('stage','cenario'),ref('artist','cantor'),ref('band','banda')])
    const result=await call('create',{scenes:[{...sceneInput,videoPrompt:'Público aplaudindo'},
      {...sceneInput,sceneContext:'independent',videoPrompt:'Estrada em outro local'},
      {...sceneInput,sceneContext:'performance',videoPrompt:'Artista [cantor]'}]})
    expect(result.status).toBe('ok')
    const scenes=[...h.batches.values()][0].scenes
    expect(scenes.map((s:any)=>s.refOverrides.includeIds)).toEqual([['stage'],[],['artist','stage']])
    expect(scenes[0].refOverrides.editorReferenceLock).toBe(true)
  })
  it('bloqueia cenário ausente/não autorizado e quadro inicial sem proveniência de cenário',async()=>{
    await call('link',{projectId:'flow'})
    h.refs.set('flow',[ref('artist','cantor')])
    expect((await call('create',{scenes:[{...sceneInput,videoPrompt:'Plateia'}]})).status).toBe('fatal_error')
    h.refs.set('flow',[ref('stage','cenario'),ref('artist','cantor')])
    expect((await call('create',{scenes:[{...sceneInput,mode:'image_then_animate',videoPrompt:'Plateia',startImageId:'artist'}]})).status).toBe('fatal_error')
    expect(h.start).not.toHaveBeenCalled()
    expect((await call('create',{scenes:[{...sceneInput,mode:'image_then_animate',videoPrompt:'Movimento da câmera',startImageId:'stage'}]})).status).toBe('ok')
  })
  it('revisa o plano sem criar lote; confirma somente o ID do projeto e revalida referências',async()=>{
    await call('link',{projectId:'flow'})
    const plan=await call('plan',{scenes:[{...sceneInput,videoPrompt:'Plateia'}]})
    expect(plan.status).toBe('ok')
    const saved=getPendingEditorAtlasFlowPlan('ed')!
    expect(saved.scenes[0].references).toEqual([{id:'stage',name:'cenario'}])
    expect(h.createBatch).not.toHaveBeenCalled();expect(h.start).not.toHaveBeenCalled()
    expect((await confirmPendingEditorAtlasFlowPlan('other',saved.id)).status).toBe('fatal_error')
    expect((await confirmPendingEditorAtlasFlowPlan('ed','stale')).status).toBe('fatal_error')
    h.refs.set('flow',[ref('stage','cenario',{fileHash:'modified'})])
    expect((await confirmPendingEditorAtlasFlowPlan('ed',saved.id)).status).toBe('fatal_error')
    expect(h.start).not.toHaveBeenCalled()
    h.refs.set('flow',[ref('stage','cenario')])
    expect((await confirmPendingEditorAtlasFlowPlan('ed',saved.id)).status).toBe('ok')
    expect(getPendingEditorAtlasFlowPlan('ed')).toBeNull()
    expect((await confirmPendingEditorAtlasFlowPlan('ed',saved.id)).status).toBe('fatal_error')
    expect(h.start).toHaveBeenCalledTimes(1)
  })
  it('nega IDs de outro projeto e referências sem autorização, sem criar ou iniciar lotes',async()=>{
    await call('link',{projectId:'flow'})
    expect((await call('create',{scenes:[{...sceneInput,referenceIds:['other-artist']}]})).status).toBe('fatal_error')
    h.refs.set('flow',[ref('stage','cenario',{uploadRightsConsented:false})])
    expect((await call('create',{scenes:[sceneInput]})).status).toBe('fatal_error')
    expect(h.createBatch).not.toHaveBeenCalled();expect(h.start).not.toHaveBeenCalled()
  })
  it('não escolhe fallback pago ou preço de modalidade diferente',async()=>{
    expect(flowModelZeroCredit({...video,credits:{'720p-4s':0,'720p-8s':10}},8,'720p')).toBe(false)
    expect(flowModelZeroCredit({...video,credits:{'720p-4s':0,'1080p-8s':10}},8,'720p')).toBe(false)
    expect(flowModelZeroCredit({...video,credits:{'720p-8s':0,'1080p-8s':10}},8,'720p')).toBe(true)
    expect(flowModelZeroCredit({...video,credits:undefined},8,'720p')).toBe(false)
    await call('link',{projectId:'flow'})
    h.caps.mockResolvedValue({connected:true,authenticated:true,isMock:false,providerId:'atlas_flow',maxReferenceImages:4,image:group(image),directVideo:group({...video,credits:10}),imageToVideo:group(video)})
    expect((await call('create',{scenes:[sceneInput]})).status).toBe('fatal_error')
    expect(h.start).not.toHaveBeenCalled()
  })
  it('reconcilia o vídeo somente quando salvo, importa e posiciona mudo uma única vez',async()=>{
    await call('link',{projectId:'flow'})
    await call('create',{scenes:[sceneInput]})
    await reconcileEditorAtlasFlow();expect(h.importAsset).not.toHaveBeenCalled()
    const batch=[...h.batches.values()][0],s=batch.scenes[0]
    s.status='completed';s.selectedVideoAssetId='flow-asset';s.assets=[{id:'flow-asset',kind:'direct_video',approvalStatus:'approved',filePath:fileURLToPath(import.meta.url)}]
    await reconcileEditorAtlasFlow()
    expect(h.importAsset).toHaveBeenCalledTimes(1)
    expect(h.editors.get('ed').timeline.clips).toHaveLength(1)
    expect(h.editors.get('ed').timeline.clips[0]).toMatchObject({assetId:'editor-asset',start:3,outPoint:6,volume:0,muted:true})
    await reconcileEditorAtlasFlow()
    expect(h.importAsset).toHaveBeenCalledTimes(1);expect(h.updateProject).toHaveBeenCalledTimes(1)
    expect((await call('status',{batchId:batch.id})).data).toMatchObject({editorImports:{[s.id]:{assetId:'editor-asset'}}})
  })
  it('preserva timeline e cria camada adicional se outro B-roll ocupa o mesmo intervalo',()=>{
    const p=makeEditor()
    const one=placeAtlasFlowClip(p,'a','video',8,{startSec:1,durationSec:5},'id1')
    const two=placeAtlasFlowClip({...p,timeline:one.timeline},'b','video',8,{startSec:2,durationSec:4},'id2')
    expect(two.timeline.clips).toContainEqual(one.timeline.clips[0])
    expect(two.timeline.clips[0]?.trackId).not.toBe(two.timeline.clips[1]?.trackId)
    expect(placeAtlasFlowClip({...p,timeline:two.timeline},'b','video',8,{startSec:2,durationSec:4},'id2').timeline.clips).toHaveLength(2)
  })
  it('promove direct_video com referências (Ingredients) de 4s/6s para 8s no Flow preservando recorte de 4s na timeline e trava zero créditos',async()=>{
    await call('link',{projectId:'flow'})
    const veoLite={id:'Veo 3.1 - Lite [Lower Priority]',label:'Veo 3.1 - Lite [Lower Priority]',discoveredFromProvider:true,credits:{'720p-4s':0,'720p-6s':0,'720p-8s':0},durations:[4,6,8],resolutions:['720p'],aspectRatios:['16:9'],supportsReferenceImages:true}
    h.caps.mockResolvedValue({connected:true,authenticated:true,isMock:false,providerId:'flowpilot',maxReferenceImages:4,image:group(image),directVideo:group(veoLite),imageToVideo:group(veoLite)})
    const created=await call('create',{scenes:[
      {mode:'direct_video',sceneContext:'audience',videoPrompt:'Plateia cantando',durationSec:4,startSec:2},
      {mode:'direct_video',sceneContext:'independent',videoPrompt:'Estrada ao entardecer',durationSec:4},
      {mode:'image_then_animate',sceneContext:'venue',videoPrompt:'Câmera lenta no palco',startImageId:'stage',durationSec:4},
    ]})
    expect(created.status).toBe('ok')
    const batch=[...h.batches.values()][0]
    // 1) direct_video + ref (Ingredients) -> 8s no Flow (evita submit_not_ready)
    expect(batch.scenes[0].settings.durationSec).toBe(8)
    // 2) direct_video sem ref (texto puro) -> mantém 4s
    expect(batch.scenes[1].settings.durationSec).toBe(4)
    // 3) image_then_animate (Frames/startFrame) -> mantém 4s
    expect(batch.scenes[2].settings.durationSec).toBe(4)
    // Reconciliação recorta o vídeo de 8s para os 4s pedidos na timeline
    const s0=batch.scenes[0]
    s0.status='completed';s0.selectedVideoAssetId='vid-8s';s0.assets=[{id:'vid-8s',kind:'direct_video',approvalStatus:'approved',filePath:fileURLToPath(import.meta.url)}]
    await reconcileEditorAtlasFlow()
    expect(h.editors.get('ed').timeline.clips[0]).toMatchObject({start:2,outPoint:4})
    // Se 8s fosse pago, falha fechado sem gerar
    const paid8s={...veoLite,credits:{'720p-4s':0,'720p-8s':10}}
    h.caps.mockResolvedValue({connected:true,authenticated:true,isMock:false,providerId:'flowpilot',maxReferenceImages:4,image:group(image),directVideo:group(paid8s),imageToVideo:group(paid8s)})
    expect((await call('create',{scenes:[{mode:'direct_video',sceneContext:'audience',videoPrompt:'Outra cena',durationSec:4}]})).status).toBe('fatal_error')
  })
})
