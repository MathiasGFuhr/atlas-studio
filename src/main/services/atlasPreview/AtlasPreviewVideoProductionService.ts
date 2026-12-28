import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { planPreviewVideos, type PreviewComfyProgress, type PreviewVideoAction, type PreviewVideoProduction, type PreviewVideoScene } from '../../../shared/atlasPreview/videoProduction'
import { countComfyJobs, type ComfyBatchView } from '../../../shared/comfy'
import { projectTimeline } from '../../../shared/atlasPreview/timeline'
import { comfyDurationSeconds } from '../../../shared/lipSyncRefs'
import { createExactReferenceSelection, toRefSnapshot, DEFAULT_VIDEO_GENERATION_SETTINGS, GOOGLE_FLOW_FALLBACK_VIDEO_MODELS } from '../../../shared/flowVideo'
import type { EditorClip, EditorTimeline } from '../../../shared/editor/types'
import { insertTextClip } from '../../../shared/editor/timelineOps'
import { automationRunning, type PreviewCatalog, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { comfyQueueService } from '../comfy'
import { sqliteComfyStore } from '../comfy/comfyStore'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { editorRepository } from '../../repositories/editorRepository'
import { importEditorMedia, probeEditorMedia } from '../editor/editorMedia'
import { runFfmpeg } from '../audio/ffmpeg'
import { uniqueExistingVideoPath } from '../comfy/outputDir'
import { projectRepository } from '../../repositories/projectRepository'
import { logger } from '../logging/logger'
import { toAtlasMediaUrl } from '../media/localImageUrl'
import { ownerStationGate } from '../security/ownerStationGate'
import { getPreviewProjectDir, readPreviewPlan, ensurePreviewVideoFlow } from './AtlasPreviewService'

const root=(id:string)=>path.join(getPreviewProjectDir(id),'video-production')
const statePath=(id:string)=>path.join(root(id),'state.json')
const sessions=new Set<string>()
const locks=new Map<string,Promise<unknown>>()
let timer:ReturnType<typeof setInterval>|undefined
function stopSession(id:string){
  sessions.delete(id)
  if(!sessions.size&&timer){clearInterval(timer);timer=undefined}
}
const message=(e:unknown)=>e instanceof Error?e.message:String(e)
const exists=(f:string)=>{try{return fs.statSync(f).isFile()&&fs.statSync(f).size>0}catch{return false}}
function read(id:string):PreviewVideoProduction|null{
  const file=statePath(id)
  if(!fs.existsSync(file))return null
  let value:PreviewVideoProduction
  // Uma queda no meio da gravação deixa o arquivo zerado; `recover` refaz o estado.
  try{value=JSON.parse(fs.readFileSync(file,'utf8')) as PreviewVideoProduction}catch{return null}
  if(value.previewId!==id||!Array.isArray(value.scenes))throw new Error('Estado da produção de vídeos inválido.')
  return value
}
function write(state:PreviewVideoProduction){
  const file=statePath(state.previewId);fs.mkdirSync(path.dirname(file),{recursive:true})
  const temp=file+'.'+randomUUID()+'.tmp'
  // Sem o fsync, uma queda logo após o rename deixa o arquivo cheio de zeros.
  const handle=fs.openSync(temp,'w')
  try{fs.writeFileSync(handle,JSON.stringify(state,null,2));fs.fsyncSync(handle)}finally{fs.closeSync(handle)}
  fs.renameSync(temp,file)
  return state
}
function archive(state:PreviewVideoProduction){
  const dir=path.join(root(state.previewId),'history');fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,`revision-${state.revision}-${randomUUID()}.json`),JSON.stringify(state,null,2))
}
async function exclusive<T>(id:string,fn:()=>Promise<T>):Promise<T>{
  if(locks.has(id))throw new Error('Aguarde a sincronização da produção de vídeos.')
  const operation=Promise.resolve().then(fn);locks.set(id,operation)
  try{return await operation}finally{locks.delete(id)}
}
const gpuPath=(id:string)=>path.join(root(id),'gpu.json')
/**
 * Endereço do ComfyUI deste Preview. Cada projeto tem a sua GPU e nunca herda o endereço geral.
 * Sem argumento consulta; com argumento grava.
 */
export function previewGpuUrl(id:string,next?:string):string{
  if(next===undefined){
    if(fs.existsSync(gpuPath(id)))return String(JSON.parse(fs.readFileSync(gpuPath(id),'utf8')).baseUrl??'')
    // Lote iniciado antes desta regra: a GPU dele está gravada no próprio lote.
    const batch=read(id)?.batch
    return batch?.engine==='comfy'&&batch.id?sqliteComfyStore.getBatchSetup?.(batch.id)?.baseUrl??'':''
  }
  const url=next.trim().replace(/\/+$/,'')
  if(url&&!/^https?:\/\/[^\s/]+/i.test(url))throw new Error('Informe o endereço completo do ComfyUI, começando com http:// ou https://.')
  fs.mkdirSync(root(id),{recursive:true})
  fs.writeFileSync(gpuPath(id),JSON.stringify({baseUrl:url}))
  return url
}
function currentApproved(id:string,revision:number){
  const p=readPreviewPlan(id)
  if(p.revision!==revision||p.approvedRevision!==revision||automationRunning(p.automation))throw new Error('Aprove a montagem atual antes de produzir vídeos.')
  return p
}
function checkAssets(p:PreviewProject,state:PreviewVideoProduction){
  if(!exists(p.masterPath)||state.scenes.some(s=>s.status!=='skipped'&&!exists(s.framePath)))throw new Error('Música ou frame aprovado ausente no disco.')
}
function settingsKeys(p:PreviewProject){
  const cfg=sqliteComfyStore.getConfig()
  const flow=p.flowBatchId?flowVideoRepository.getBatch(p.flowBatchId)?.defaultSettings:undefined
  // No credentials are persisted in the production plan.
  return {
    comfyPreset:cfg.workflowPreset,
    comfySettingsKey:createHash('sha256').update(JSON.stringify([cfg.workflowPreset,cfg.workflowMapping,cfg.durationPadding,cfg.trimToAudio,cfg.cropTo1080p,sqliteComfyStore.getWorkflow()])).digest('hex'),
    flowModel:flow?.videoModel??undefined,
    flowSettingsKey:createHash('sha256').update(JSON.stringify([{...DEFAULT_VIDEO_GENERATION_SETTINGS,...flow},flowVideoQueueService.getActiveProviderId()])).digest('hex'),
  }
}
function fingerprint(s:PreviewVideoScene,settingsKey?:string){
  // Hash avoids gigantic paths and accounts for the prompt, timing, frame and workflow.
  return createHash('sha256').update(s.fingerprint).update(settingsKey??'').digest('hex')
}
function flowDurations(p:PreviewProject){
  const settings=p.flowBatchId?flowVideoRepository.getBatch(p.flowBatchId)?.defaultSettings:undefined
  const model=GOOGLE_FLOW_FALLBACK_VIDEO_MODELS.find(m=>m.id===settings?.videoModel)
  return model?.durations?.length?model.durations:[8]
}
/** Planos salvos antes da regra de motor: só o que ainda não foi enviado muda. Vídeo pronto ou em andamento fica como está. */
function alignEngines(p:PreviewProject,state:PreviewVideoProduction,statuses:PreviewVideoScene['status'][]=['waiting','failed']){
  const pending=state.scenes.filter(s=>statuses.includes(s.status))
  if(!pending.length)return false
  const planned=new Map(planPreviewVideos(p,state.comfyPreset).scenes.map(s=>[s.sceneId,s]))
  let changed=false
  for(const s of pending){
    const next=planned.get(s.sceneId)
    if(!next||next.engine===s.engine)continue
    s.engine=next.engine;s.prompt=next.prompt
    s.fingerprint=fingerprint(next,next.engine==='comfy'?state.comfySettingsKey:state.flowSettingsKey)
    changed=true
  }
  return changed
}
function validatePlan(p:PreviewProject,state:PreviewVideoProduction){
  checkAssets(p,state)
  const max=Math.max(...flowDurations(p))
  for(const s of state.scenes){
    if(s.status==='skipped')continue
    if(s.engine==='flow'&&s.end-s.start>max+1e-6)throw new Error(`${s.title}: o modelo Flow selecionado admite até ${max}s. Divida a cena na timeline.`)
  }
}
/**
 * Estado ausente ou ilegível: o que já foi gerado continua valendo. Os vídeos salvos da revisão
 * voltam como prontos e o lote do ComfyUI é reatado, para nada pago ser enviado de novo.
 */
async function recover(id:string):Promise<PreviewVideoProduction|null>{
  const file=statePath(id),broken=fs.existsSync(file)
  let p:PreviewProject
  try{p=readPreviewPlan(id);currentApproved(id,p.revision)}catch{return null}
  const revisionDir=path.join(root(id),'revision-'+p.revision)
  const folder=path.join(revisionDir,'videos')
  const files=fs.existsSync(folder)?fs.readdirSync(folder).map(name=>path.join(folder,name)).filter(exists).sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs):[]
  const views=comfyQueueService.listViews().filter(v=>v.batch.outputDir?.startsWith(revisionDir+path.sep))
  if(!files.length&&!views.length)return null
  const keys=settingsKeys(p),state=Object.assign(planPreviewVideos(p,keys.comfyPreset),keys)
  for(const s of state.scenes){
    s.fingerprint=fingerprint(s,s.engine==='comfy'?keys.comfySettingsKey:keys.flowSettingsKey)
    if(s.status!=='waiting')continue
    for(const video of files.filter(f=>path.basename(f).startsWith(s.number+'-'))){
      const probe=await probeEditorMedia(video).catch(()=>null)
      if(probe?.kind!=='video'||probe.duration+0.05<s.end-s.start)continue
      s.video={path:video,url:toAtlasMediaUrl(video),duration:probe.duration,width:probe.width,height:probe.height,fps:probe.fps};s.status='ready'
      break
    }
  }
  // Entregues pelo ComfyUI e ainda não importados.
  for(const view of views)for(const job of view.jobs){
    const s=state.scenes.find(x=>x.sceneId===job.refId&&x.status==='waiting')
    if(s&&job.status==='done'&&job.outputPath)await saveVideo(state,s,job.outputPath).catch(()=>undefined)
  }
  const open=[...views].reverse().find(v=>v.batch.status==='running'||v.batch.status==='paused')
  if(open){
    const sceneIds=state.scenes.filter(s=>open.jobs.some(j=>j.refId===s.sceneId)).map(s=>s.sceneId)
    state.batch={engine:'comfy',token:randomUUID(),id:open.batch.id,sceneIds,location:open.batch.outputDir}
    state.status='paused';pauseProvider(state)
  }
  if(broken){
    const history=path.join(root(id),'history');fs.mkdirSync(history,{recursive:true})
    fs.renameSync(file,path.join(history,`state-corrompido-${randomUUID()}.json`))
  }
  logger.warn('atlas_preview.video.state_recovered',{previewId:id,ready:readyScenes(state).length,batch:state.batch?.id??null})
  return write(state)
}
export async function preparePreviewVideos(id:string,revision:number){
  return exclusive(id,async()=>{
    const p=currentApproved(id,revision),old=read(id)??await recover(id),keys=settingsKeys(p)
    if(old?.revision===revision&&old.comfySettingsKey===keys.comfySettingsKey&&old.flowSettingsKey===keys.flowSettingsKey){
      const changed=alignEngines(p,old)
      validatePlan(p,old)
      return changed?write(old):old
    }
    if(old?.batch||old?.status==='running'||old?.status==='uncertain')throw new Error('Resolva ou encerre o lote anterior antes de preparar outra revisão.')
    const state=Object.assign(planPreviewVideos(p,keys.comfyPreset),keys)
    if(old?.revision===revision)state.deliveryNumber=old.deliveryNumber+1
    // Reuse only exact unchanged generated inputs with verified files from the old revision.
    for(const s of state.scenes){
      s.fingerprint=fingerprint(s,s.engine==='comfy'?keys.comfySettingsKey:keys.flowSettingsKey)
      const previous=old?.scenes.find(x=>x.sceneId===s.sceneId&&x.fingerprint===s.fingerprint&&x.status==='ready'&&x.video&&exists(x.video.path))
      if(previous&&s.status==='waiting'){s.status='ready';s.video=previous.video}
      const otherEngine=old?.scenes.find(x=>x.sceneId===s.sceneId&&x.engine!==s.engine&&x.status==='ready'&&x.video&&exists(x.video.path)&&x.start===s.start&&x.end===s.end&&x.framePath===s.framePath&&(old.revision===revision||x.prompt===s.prompt))
      if(otherEngine&&s.status==='waiting')Object.assign(s,{status:'ready',video:otherEngine.video,engine:otherEngine.engine,fingerprint:otherEngine.fingerprint,prompt:otherEngine.prompt})
    }
    validatePlan(p,state)
    if(old)archive(old)
    return write(state)
  })
}
/**
 * Cópia para o usuário em `{pasta do projeto de música}/previa`. Fica fora de `lipsync`, que o LipSync
 * do projeto reaproveita pelo número da cena. O original continua na Prévia; falhar aqui não para a produção.
 */
function copyToProjectFolder(state:PreviewVideoProduction,s:PreviewVideoScene,source:string){
  try{
    const folder=projectRepository.get(readPreviewPlan(state.previewId).sourceProjectId)?.projectFolderPath?.trim()
    if(!folder||!fs.existsSync(folder))return
    const target=uniqueExistingVideoPath(path.join(folder,'previa',`${s.number}${path.extname(source)}`))
    fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL)
  }catch(e){logger.warn('atlas_preview.video.folder_copy_failed',{previewId:state.previewId,scene:s.number,message:message(e)})}
}
async function saveVideo(state:PreviewVideoProduction,s:PreviewVideoScene,source:string){
  if(!exists(source))throw new Error('O provedor não entregou um arquivo de vídeo válido.')
  const probe=await probeEditorMedia(source)
  if(probe.kind!=='video'||probe.width<=0||probe.height<=0||!Number.isFinite(probe.duration)||probe.duration+0.05<s.end-s.start)throw new Error('Vídeo inválido ou curto demais para ocupar a cena sem perder sincronismo.')
  const directory=path.join(root(state.previewId),'revision-'+state.revision,'videos')
  fs.mkdirSync(directory,{recursive:true})
  const target=path.join(directory,`${s.number}-${randomUUID()}${path.extname(source)}`)
  fs.copyFileSync(source,target)
  if(s.video)(s.previousVideos??=[]).push(s.video)
  s.video={path:target,url:toAtlasMediaUrl(target),duration:probe.duration,width:probe.width,height:probe.height,fps:probe.fps}
  s.status='ready';delete s.error
  copyToProjectFolder(state,s,target)
}
function buildComfyProgress(view:ComfyBatchView):PreviewComfyProgress{
  return {
    batchId:view.batch.id,
    batchStatus:view.batch.status,
    managedRunpod:Boolean(view.managedRunpod),
    message:view.batch.lastError??null,
    counts:view.counts??countComfyJobs(view.jobs),
    ...(view.batch.createdAt?{createdAt:view.batch.createdAt}:{}),
    ...(view.batch.updatedAt?{updatedAt:view.batch.updatedAt}:{}),
    ...(view.batch.outputDir?{outputDir:view.batch.outputDir}:{}),
    ...(view.timing?{timing:view.timing}:{}),
  }
}
async function refresh(state:PreviewVideoProduction){
  const batch=state.batch
  if(!batch){delete state.comfyProgress;return}
  if(!batch.id&&batch.location){
    if(batch.engine==='comfy')batch.id=comfyQueueService.listViews().find(v=>v.batch.outputDir===batch.location)?.batch.id
    else if(batch.flowProjectId)batch.id=flowVideoRepository.listBatches(batch.flowProjectId).find(b=>b.title===batch.location)?.id
  }
  if(!batch.id){
    state.status='uncertain';state.error='Envio interrompido antes de confirmar o ID do lote. Confira a fila do provedor; não será repetido automaticamente.'
    for(const s of state.scenes.filter(x=>batch.sceneIds.includes(x.sceneId)&&x.status!=='ready'))s.status='uncertain'
    write(state);return
  }
  const targets=state.scenes.filter(s=>batch.sceneIds.includes(s.sceneId))
  let settled=true
  if(batch.engine==='comfy'){
    const view=comfyQueueService.view(batch.id)
    if(!view){delete state.comfyProgress;state.status='uncertain';state.error='Lote ComfyUI não encontrado. Não será reenviado.';write(state);return}
    state.comfyProgress=buildComfyProgress(view)
    for(const s of targets){
      if(s.status==='ready'||s.status==='failed'){delete s.comfyJobStatus;continue}
      const job=view.jobs.find(j=>j.refId===s.sceneId)
      if(!job){delete s.comfyJobStatus;s.status='uncertain';settled=false;continue}
      if(job.status==='done'){
        delete s.comfyJobStatus
        try{await saveVideo(state,s,job.outputPath??'')}catch(e){s.status='failed';s.error=message(e)}
      }else if(job.status==='error'||job.status==='canceled'){
        delete s.comfyJobStatus
        s.status='failed';s.error=job.error??'Geração encerrada.'
      }else{
        s.comfyJobStatus=job.status
        s.status=job.status==='pending'?'queued':'running';settled=false
      }
    }
    if(view.batch.status==='paused'&&state.status==='running'){state.status='paused';if(view.batch.lastError)state.error=view.batch.lastError;stopSession(state.previewId)}
    if(view.batch.status==='running')settled=false
  }else{
    delete state.comfyProgress
    const remote=flowVideoRepository.getBatch(batch.id)
    if(!remote){state.status='uncertain';state.error='Lote Flow não encontrado. Não será reenviado.';write(state);return}
    for(const s of targets){
      if(s.status==='ready'||s.status==='failed')continue
      const r=remote.scenes.find(x=>x.id===batch.flowSceneIds?.[s.sceneId])
      if(!r){if(remote.status!=='running'&&!remote.scenes.some(x=>x.jobs.some(j=>j.status==='queued'||j.status==='running'||j.reconciliationRequired))){s.status='failed';s.error='Cena não enviada ao Flow.'}else{s.status='uncertain';settled=false}continue}
      if(r.jobs.some(j=>j.reconciliationRequired||j.status==='reconciliation_required')){
        s.status='uncertain';s.error='O Flow precisa reconciliar a tarefa anterior.';settled=false;state.status='uncertain'
      }else if(r.status==='completed'){
        const result=r.assets.find(a=>a.id===r.selectedVideoAssetId&&a.kind==='animated_video'&&!a.isMock)
          ?? [...r.assets].reverse().find(a=>a.kind==='animated_video'&&!a.isMock&&a.approvalStatus!=='rejected')
        try{await saveVideo(state,s,result?.filePath??'')}catch(e){s.status='failed';s.error=message(e)}
      }else if(r.status==='failed'||r.status==='cancelled'){s.status='failed';s.error=r.errorMessage??'Geração encerrada.'}
      else{s.status=['generating_video','generating_image'].includes(r.status)?'running':'queued';settled=false}
    }
    if(remote.status==='paused'&&state.status==='running'){state.status='paused';stopSession(state.previewId)}
    if(remote.status==='running')settled=false
  }
  if(settled){delete state.batch;delete state.comfyProgress}
  if(state.status==='uncertain'){
    stopSession(state.previewId)
    if(!state.batch&&!state.scenes.some(s=>s.status==='uncertain')){state.status='paused';delete state.error}
  }
  write(state)
}
async function startComfy(p:PreviewProject,state:PreviewVideoProduction,targets:PreviewVideoScene[]){
  const dir=path.join(root(p.id),'revision-'+state.revision,'comfy-'+randomUUID(),'lipsync')
  const cfg=sqliteComfyStore.getConfig(),plans=[]
  if(!sqliteComfyStore.getWorkflow()||!cfg.workflowMapping)throw new Error('Selecione e configure o workflow do ComfyUI antes de gerar.')
  if(cfg.lipsyncRunpodAutomatic){
    if(!cfg.hasRunpodApiKey)throw new Error('Salve a chave RunPod nas Configurações para usar GPU automática.')
    if(cfg.workflowPreset==='custom')throw new Error('GPU automática é compatível com os presets LTX-2.3 oficiais. Use URL manual para workflow personalizado.')
  }
  const gpu=cfg.lipsyncRunpodAutomatic?undefined:previewGpuUrl(p.id)
  if(gpu==='')throw new Error('Informe o endereço da GPU deste projeto, ou use a GPU automática.')
  fs.mkdirSync(dir,{recursive:true})
  for(const s of targets){
    const audio=path.join(dir,`audio-${s.number}.wav`)
    await runFfmpeg(['-y','-ss',s.start.toFixed(6),'-i',p.masterPath,'-t',(s.end-s.start).toFixed(6),'-vn','-c:a','pcm_s16le',audio])
    plans.push({refId:s.sceneId,sceneNumber:s.number,imagePath:s.framePath,audioPath:audio,prompt:s.prompt,duration:comfyDurationSeconds(s.end-s.start,Math.max(1,cfg.durationPadding))!})
  }
  await ownerStationGate.assertAllowed();currentApproved(p.id,state.revision)
  if(!sessions.has(p.id))throw new Error('Produção pausada antes do envio.')
  state.batch={engine:'comfy',token:randomUUID(),sceneIds:targets.map(s=>s.sceneId),location:dir}
  write(state)
  let view:ComfyBatchView
  try{
    // Null source ID keeps existing Live Director and editor ingestion untouched.
    view=comfyQueueService.startBatch({projectId:null,outputDir:dir,scenes:plans,reuseExistingOutputs:false,queueSizeLimit:3,...(gpu?{baseUrl:gpu}:{})})
  }catch(e){
    const created=comfyQueueService.listViews().find(v=>v.batch.outputDir===dir)
    if(!created)delete state.batch
    else state.batch.id=created.batch.id
    write(state)
    throw e
  }
  state.batch.id=view.batch.id
  state.comfyProgress=buildComfyProgress(view)
  for(const s of targets){s.status='queued';s.comfyJobStatus='pending'}
  write(state)
}
async function startFlow(p:PreviewProject,state:PreviewVideoProduction,targets:PreviewVideoScene[]){
  const frameBatch=ensurePreviewVideoFlow(p.id,state.revision)
  const cfg={...DEFAULT_VIDEO_GENERATION_SETTINGS,...frameBatch.defaultSettings,aspectRatio:'16:9',imageVariants:1}
  const provider=flowVideoQueueService.getActiveProvider()
  if(provider.isMock)throw new Error('Selecione um provedor Flow real para produzir vídeos.')
  const caps=await (provider.capabilitiesForDispatch?.()??provider.capabilities())
  if(!caps.connected||!caps.authenticated||!caps.imageToVideo.supported)throw new Error(caps.authHint||'O Flow não está pronto para animar imagens.')
  const model=caps.imageToVideo.models.find(m=>m.id===cfg.videoModel)??(!cfg.videoModel?(caps.imageToVideo.models.find(m=>/veo 3\.1.*lite.*lower priority/i.test(m.id))??caps.imageToVideo.models.find(m=>/veo 3\.1.*lite/i.test(m.id))??caps.imageToVideo.models[0]):undefined)
  if(!model)throw new Error('Modelo de animação do Flow indisponível.')
  state.flowModel=model.id
  const durations=model.durations?.length?model.durations:flowDurations(p)
  const durationByScene=new Map(targets.map(s=>[s.sceneId,[...durations].sort((a,b)=>a-b).find(d=>d+1e-6>=s.end-s.start)]))
  if([...durationByScene.values()].some(d=>!d))throw new Error('Há cenas mais longas que o modelo Flow ativo. Divida as cenas na timeline.')
  await ownerStationGate.assertAllowed();currentApproved(p.id,state.revision)
  if(!sessions.has(p.id))throw new Error('Produção pausada antes do envio.')
  const token=randomUUID(),title='Atlas Preview · Vídeos · revisão '+state.revision+' · '+token.slice(0,8)
  state.batch={engine:'flow',token,sceneIds:targets.map(s=>s.sceneId),flowSceneIds:{},location:title,flowProjectId:frameBatch.projectId}
  write(state)
  const batch=flowVideoQueueService.createBatch({projectId:frameBatch.projectId,title,mode:'image_then_animate',approvalPolicy:'auto_first_valid',batchWaitPolicy:'continue_others',concurrency:3,
    flowProjectMode:frameBatch.flowProjectId?'existing':'create_new',flowProjectId:frameBatch.flowProjectId??null,flowProjectTitle:frameBatch.flowProjectTitle??p.name})
  state.batch.id=batch.id;write(state)
  for(const s of targets){
    const ref=flowImagesRegistry.registerImage({projectId:batch.projectId,localPath:s.framePath,name:'Frame aprovado · '+s.title,type:'imagem_aprovada',origin:'project_folder',approvalStatus:'approved',reusable:true,uploadRightsConsented:true})
    const before=new Set(flowVideoRepository.getBatch(batch.id)?.scenes.map(x=>x.id))
    const created=flowVideoQueueService.addScene(batch.id,{mode:'image_then_animate',surface:'videos',imagePrompt:'',videoPrompt:s.prompt,motionPrompt:s.prompt,useApprovedImageId:ref.id,
      refOverrides:{...createExactReferenceSelection([]),editorReferenceLock:true,editorStartFrameSnapshot:toRefSnapshot(ref)},
      settings:{...cfg,videoModel:model.id,durationSec:durationByScene.get(s.sceneId)!}})
    const scene=created?.scenes.find(x=>!before.has(x.id));if(!scene)throw new Error('Não foi possível criar a cena de vídeo no Flow.')
    state.batch.flowSceneIds![s.sceneId]=scene.id
    write(state)
  }
  await ownerStationGate.assertAllowed();currentApproved(p.id,state.revision)
  if(!sessions.has(p.id))throw new Error('Produção pausada antes do envio.')
  await flowVideoQueueService.startBatch(batch.id,{confirmedPaidRun:true,bulk:true})
  for(const s of targets)s.status='queued'
  write(state)
}
const visibleScenes=(state:PreviewVideoProduction)=>state.scenes.filter(s=>s.status!=='skipped')
const readyScenes=(state:PreviewVideoProduction)=>state.scenes.filter(s=>s.status==='ready'&&s.video&&exists(s.video.path))
const editorName=(p:PreviewProject,state:PreviewVideoProduction)=>`Atlas Preview · ${p.name} · ${p.id.slice(0,8)} R${state.revision} V${state.deliveryNumber}`

/** Acrescenta clipes sem mexer nos que já existem; se o lugar estiver ocupado, usa uma faixa própria. */
function appendClips(timeline:EditorTimeline,incoming:EditorClip[],tracks:EditorTimeline['tracks']):EditorTimeline{
  const next={...timeline,tracks:[...timeline.tracks],clips:[...timeline.clips]}
  const end=(c:EditorClip)=>c.start+c.outPoint-c.inPoint
  for(const c of incoming){
    if(next.clips.some(x=>x.id===c.id))continue
    const busy=next.clips.some(x=>x.trackId===c.trackId&&x.start<end(c)-1e-3&&end(x)>c.start+1e-3)
    const base=tracks.find(t=>t.id===c.trackId)!
    const trackId=busy?c.trackId+'-novas':c.trackId
    if(!next.tracks.some(t=>t.id===trackId)){
      const track={...base,id:trackId,name:busy?base.name+' · novas':base.name},at=next.tracks.findIndex(t=>t.id===c.trackId)
      next.tracks.splice(Math.max(0,at),0,track)
    }
    next.clips.push({...c,trackId})
  }
  return next
}

/** Leva ao Editor as cenas prontas que ainda não estão lá. Pode rodar várias vezes na mesma produção. */
async function deliver(p:PreviewProject,state:PreviewVideoProduction){
  if(state.delivered)return
  if(!readyScenes(state).length)throw new Error('Nenhum vídeo pronto para enviar ao Editor.')
  let editor=state.editorProjectId?editorRepository.getProject(state.editorProjectId):null
  if(!editor){
    // Recover the empty dedicated project if the process stopped before its ID was written.
    const name=editorName(p,state)
    editor=editorRepository.listProjects().find(e=>e.name===name&&!e.musicProjectId&&!e.musicTrackId)??editorRepository.createProject({name,aspect:'16:9',channelId:p.sourceChannelId})
    state.editorProjectId=editor.id;state.editorSceneIds=undefined;write(state)
  }
  const first=!editor.timeline.clips.length&&!state.editorSceneIds
  if(!first&&!state.editorSceneIds){
    // A montagem foi salva, mas o processo parou antes de anotar quais cenas entraram.
    if(!editor.hasAiOriginalSnapshot)throw new Error('O projeto de destino já contém edição. Nenhuma montagem foi sobrescrita.')
    const present=new Set(editor.timeline.clips.map(c=>c.id))
    state.editorSceneIds=state.scenes.filter(s=>present.has(s.sceneId)).map(s=>s.sceneId)
  }
  const sent=new Set(state.editorSceneIds??[])
  const fresh=readyScenes(state).filter(s=>!sent.has(s.sceneId))
  if(first||fresh.length){
    const files=[...(first?[p.masterPath]:[]),...fresh.map(s=>s.video!.path)]
    const imported=await importEditorMedia({projectId:editor.id,paths:files,origin:'file'})
    if(imported.errors.length||imported.assets.length!==files.length)throw new Error('Falha ao importar mídias no Editor: '+imported.errors.join('; '))
    await ownerStationGate.assertAllowed();currentApproved(p.id,state.revision)
    const data=projectTimeline(p,new Map(fresh.map(s=>[s.sceneId,s.video!])))
    const included=new Set(fresh.map(s=>s.sceneId))
    const bySource=new Map(imported.assets.map(a=>[path.resolve(a.sourcePath),a]))
    const clips=data.timeline.clips.filter(c=>first&&c.id==='master'||included.has(c.id)).map(c=>{
      const source=data.assets.get(c.assetId)!
      const asset=bySource.get(path.resolve(source.sourcePath))
      if(!asset)throw new Error('Mídia não encontrada no Editor.')
      return {...c,assetId:asset.id,sourceDuration:asset.duration}
    })
    const current=editorRepository.getProject(editor.id)
    if(!current||first&&current.timeline.clips.length)throw new Error('A timeline de destino foi alterada. Nenhuma edição manual foi sobrescrita.')
    let timeline:EditorTimeline
    if(first){
      timeline={...data.timeline,clips,tracks:[{id:'captions',kind:'text' as const,name:'Legenda',muted:false,hidden:false,locked:false},...data.timeline.tracks]}
      for(const c of p.captions??[]){
        if(c.end<=c.start||c.start>=p.duration)continue
        const result=insertTextClip(timeline,'classic-bold',{trackId:'captions',start:c.start,duration:Math.min(c.end,p.duration)-c.start,exactStart:true,title:c.text,subtitle:''})
        timeline=result.timeline
        const clip=timeline.clips.find(x=>x.id===result.clipId)
        if(clip?.text){clip.text.yPercent=88;clip.text.motionId=null;clip.text.align='center';clip.text.titleStyle={fontSizePercent:3.5,color:'#ffffff',textTransform:'none'};clip.text.showPlate=false}
      }
    }else timeline=appendClips(current.timeline,clips,data.timeline.tracks)
    const original=first?timeline:appendClips(editorRepository.getAiOriginalTimeline(editor.id)??current.timeline,clips,data.timeline.tracks)
    const updated=editorRepository.updateProject(editor.id,{timeline,expectedVersion:current.timelineVersion})
    if(!updated)throw new Error('Não foi possível salvar a timeline no Editor.')
    editorRepository.recordAiAssembledTimeline(editor.id,original,{preserveExistingOriginal:false,resetManualEdits:!current.hasManualEdits})
    state.editorSceneIds=[...sent,...included]
    onDelivered?.({projectId:editor.id,message:first?'Montagem criada com as cenas prontas do Atlas Preview.':`${fresh.length} ${fresh.length===1?'cena nova':'cenas novas'} do Atlas Preview na timeline.`})
  }
  state.delivered=visibleScenes(state).every(s=>state.editorSceneIds!.includes(s.sceneId))
  delete state.editorError
  if(state.delivered)delete state.error
  write(state)
}

let onDelivered:((event:{projectId:string;message:string})=>void)|null=null
export function onPreviewDelivered(listener:typeof onDelivered){onDelivered=listener}

/** Uma falha ao montar no Editor nunca interrompe uma geração paga; tenta de novo quando outra cena termina. */
const attempted=new Map<string,number>()
async function deliverProgress(state:PreviewVideoProduction){
  const ready=readyScenes(state),pending=ready.filter(s=>!state.editorSceneIds?.includes(s.sceneId))
  if(!pending.length||attempted.get(state.previewId)===ready.length)return
  // Projeto apagado pelo usuário no meio da produção: só a entrega final cria outro.
  if(state.editorProjectId&&!editorRepository.getProject(state.editorProjectId))return
  attempted.set(state.previewId,ready.length)
  try{await deliver(currentApproved(state.previewId,state.revision),state);attempted.delete(state.previewId)}
  catch(e){state.editorError=message(e);write(state)}
}
function pauseProvider(state:PreviewVideoProduction){
  if(!state.batch?.id)return
  if(state.batch.engine==='comfy')comfyQueueService.pause(state.batch.id)
  else flowVideoQueueService.pauseBatch(state.batch.id)
}
async function advance(id:string){
  const state=read(id);if(!state){stopSession(id);return null}
  await refresh(state)
  if(!sessions.has(id))return state
  if(state.status!=='running'){stopSession(id);return state}
  try{
    await ownerStationGate.assertAllowed()
    const p=currentApproved(id,state.revision)
    await deliverProgress(state)
    if(state.batch)return state
    if(state.scenes.some(s=>s.status==='uncertain')){state.status='uncertain';stopSession(id);return write(state)}
    const waiting=state.scenes.filter(s=>s.status==='waiting')
    // One engine at a time, so the two queues never double the configured concurrency.
    if(waiting.length){
      validatePlan(p,state)
      const keys=settingsKeys(p)
      if(waiting.some(s=>s.engine==='comfy')&&state.comfySettingsKey!==keys.comfySettingsKey||waiting.some(s=>s.engine==='flow')&&state.flowSettingsKey!==keys.flowSettingsKey)
        throw new Error('O workflow ou modelo mudou. Atualize o plano de vídeos antes de iniciar.')
      const engine=waiting.some(s=>s.engine==='comfy')?'comfy':'flow'
      const targets=waiting.filter(s=>s.engine===engine)
      if(engine==='comfy')await startComfy(p,state,targets)
      else await startFlow(p,state,targets)
      return state
    }
    if(state.scenes.some(s=>s.status==='failed')){state.status='failed';stopSession(id);return write(state)}
    await deliver(p,state)
    if(!state.delivered)throw new Error('Há vídeo pronto sem arquivo no disco. Regenere a cena antes de concluir.')
    state.status='complete';stopSession(id);return write(state)
  }catch(e){
    state.error=message(e)
    if(state.batch&&!state.batch.id)state.status='uncertain'
    else{pauseProvider(state);state.status='paused'}
    stopSession(id);return write(state)
  }
}
function schedule(id:string){
  sessions.add(id)
  if(!timer){timer=setInterval(()=>{
    for(const id of sessions)if(!locks.has(id))void exclusive(id,()=>advance(id)).catch(()=>stopSession(id))
    if(!sessions.size&&timer){clearInterval(timer);timer=undefined}
  },2000);timer.unref()}
}
/** Vídeos sendo gerados agora: esta sessão está produzindo ou a fila do provedor ainda roda o lote. */
function videoRun(id:string){
  try{
    const state=read(id);if(!state)return
    const {batch}=state
    const queued=batch?.id?(batch.engine==='comfy'?comfyQueueService.view(batch.id)?.batch.status:flowVideoRepository.getBatch(batch.id)?.status):undefined
    if(!sessions.has(id)&&queued!=='running')return
    const scenes=visibleScenes(state)
    return {ready:scenes.filter(s=>s.status==='ready').length,total:scenes.length}
  }catch{return}
}
export function withPreviewVideoActivity(catalog:PreviewCatalog):PreviewCatalog{
  return {...catalog,previews:catalog.previews.map(item=>{const run=videoRun(item.id);return run?{...item,videoRun:run}:item})}
}
export async function getPreviewVideos(id:string){
  if(locks.has(id))return read(id)
  return exclusive(id,async()=>{
    const state=read(id)??await recover(id);if(!state)return null
    await refresh(state)
    if(!sessions.has(id)&&!state.batch){
      // Montagem mudou ou perdeu a aprovação: o plano antigo fica só para consulta.
      try{if(alignEngines(currentApproved(id,state.revision),state))write(state)}catch{/* consulta apenas */}
    }
    if(state.status==='running'&&!sessions.has(id)){pauseProvider(state);state.status='paused';write(state)}
    return state
  })
}
export async function controlPreviewVideos(id:string,revision:number,action:PreviewVideoAction,confirmed:boolean,sceneId?:string){
  if(action==='pause'||action==='cancel'){
    const current=read(id)
    if(current?.revision===revision){stopSession(id);await locks.get(id)?.catch(()=>undefined)}
  }
  return exclusive(id,async()=>{
    const state=read(id)
    if(!state||state.revision!==revision)throw new Error('Prepare a revisão antes de produzir vídeos.')
    if(action==='pause'){stopSession(id);if(state.status==='complete')return state;pauseProvider(state);state.status='paused';return write(state)}
    if(action==='cancel'){
      stopSession(id)
      if(state.batch&&!state.batch.id)throw new Error('Envio sem confirmação: confira a fila do provedor e use "Já conferi — liberar".')
      if(state.batch?.id){
        if(state.batch.engine==='comfy')await comfyQueueService.cancel(state.batch.id)
        else await flowVideoQueueService.cancelPendingOrActive(state.batch.id)
      }
      state.status='paused';await refresh(state)
      if(!state.batch)for(const s of state.scenes.filter(x=>x.status==='waiting')){s.status='failed';s.error='Produção interrompida.'}
      return write(state)
    }
    if(action==='release'){
      if(!confirmed)throw new Error('Confirme que você já conferiu estes vídeos no provedor.')
      stopSession(id)
      await refresh(state)
      const batch=state.batch
      const known=batch?.id&&(batch.engine==='comfy'?comfyQueueService.view(batch.id):flowVideoRepository.getBatch(batch.id))
      const note='Liberada após a sua conferência no provedor. Regenere quando quiser.'
      for(const s of state.scenes.filter(x=>x.status==='uncertain'||!known&&batch?.sceneIds.includes(x.sceneId)&&x.status!=='ready')){
        const flowScene=batch?.flowSceneIds?.[s.sceneId]
        if(flowScene)flowVideoQueueService.acknowledgeSceneReconciliation(flowScene)
        delete s.comfyJobStatus;s.status='failed';s.error=note
      }
      if(!known){delete state.batch;delete state.comfyProgress}
      state.status='paused';delete state.error
      await refresh(state)
      return write(state)
    }
    const p=currentApproved(id,revision)
    if(action==='deliver'){await deliver(p,state);if(state.delivered)state.status='complete';return write(state)}
    if(!confirmed)throw new Error('Autorize custos de GPU/Flow e envio das referências antes de iniciar.')
    if(sessions.has(id))return state
    await refresh(state)
    if(state.status==='uncertain'||state.scenes.some(s=>s.status==='uncertain'))throw new Error('Há uma tarefa incerta; confirme o resultado no provedor antes de reenviar.')
    if(action==='retry'){
      if(state.batch)throw new Error('Aguarde o lote atual terminar.')
      const targets=state.scenes.filter(s=>sceneId?s.sceneId===sceneId&&(s.status==='failed'||s.status==='ready'):s.status==='failed')
      if(!targets.length)throw new Error('Não há cenas elegíveis para regenerar.')
      if(state.delivered||targets.some(s=>state.editorSceneIds?.includes(s.sceneId))){archive(state);state.deliveryNumber++;delete state.editorProjectId;delete state.editorSceneIds;state.delivered=false}
      attempted.delete(id)
      for(const s of targets){s.status='waiting';delete s.error}
    }else if(state.status==='complete'||state.status==='failed')throw new Error('Use regenerar para as cenas desejadas.')
    alignEngines(p,state)
    validatePlan(p,state)
    if(state.batch?.id){
      if(state.batch.engine==='comfy')comfyQueueService.resume(state.batch.id)
      else{
        const flow=flowVideoRepository.getBatch(state.batch.id)
        if(!flow||Object.keys(state.batch.flowSceneIds??{}).length!==state.batch.sceneIds.length)throw new Error('Lote Flow incompleto; encerre o lote antes de gerar novamente.')
        if(flow.scenes.some(s=>s.status==='draft'))await flowVideoQueueService.startBatch(flow.id,{confirmedPaidRun:true,bulk:true})
        else await flowVideoQueueService.resumeBatch(state.batch.id)
      }
    }
    state.status='running';delete state.error;write(state);schedule(id)
    return state
  })
}
