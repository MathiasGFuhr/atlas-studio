import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { planPreviewVideos, sameSceneInFormerPrompt, type PreviewComfyProgress, type PreviewVideoAction, type PreviewVideoFile, type PreviewVideoProduction, type PreviewVideoScene } from '../../../shared/atlasPreview/videoProduction'
import { countComfyJobs, getBuiltInComfyWorkflow, type ComfyBatchView } from '../../../shared/comfy'
import { projectTimeline } from '../../../shared/atlasPreview/timeline'
import { comfyDurationSeconds } from '../../../shared/lipSyncRefs'
import { createExactReferenceSelection, toRefSnapshot, defaultFlowAnimationModel, findAccountFlowVideoModel, resolveAccountFlowVideoModels, DEFAULT_VIDEO_GENERATION_SETTINGS, GOOGLE_FLOW_FALLBACK_VIDEO_MODELS } from '../../../shared/flowVideo'
import type { EditorClip, EditorTimeline } from '../../../shared/editor/types'
import { automationRunning, type PreviewCatalog, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { comfyQueueService } from '../comfy'
import { sqliteComfyStore } from '../comfy/comfyStore'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { editorRepository } from '../../repositories/editorRepository'
import { importEditorMedia, probeEditorMedia } from '../editor/editorMedia'
import { runFfmpeg } from '../audio/ffmpeg'
import { toAtlasMediaUrl } from '../media/localImageUrl'
import { getPreviewProjectDir, readPreviewPlan, ensurePreviewVideoFlow } from './AtlasPreviewService'
import { addPreviewCaptions, CAPTION_TRACK } from '../../../shared/atlasPreview/showTimeline'
import { showOfPreview } from './PreviewShowStore'
import { hasDurableJson, readJsonDurable, writeJsonDurable, writeJsonFsync } from './durableJson'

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
  if(!hasDurableJson(file))return null
  const isValid=(v:unknown):v is PreviewVideoProduction=>Boolean(v&&typeof v==='object'&&(v as PreviewVideoProduction).previewId===id&&Array.isArray((v as PreviewVideoProduction).scenes))
  try{
    return readJsonDurable(file,isValid)
  }catch(err){
    if(err instanceof Error&&err.message.includes('Conteúdo JSON inválido'))throw new Error('Estado da produção de vídeos inválido.')
    throw err
  }
}
function write(state:PreviewVideoProduction){
  writeJsonDurable(statePath(state.previewId),state)
  return state
}
function archive(state:PreviewVideoProduction){
  const dir=path.join(root(state.previewId),'history')
  writeJsonFsync(path.join(dir,`revision-${state.revision}-${randomUUID()}.json`),state)
}
async function exclusive<T>(id:string,fn:()=>Promise<T>):Promise<T>{
  if(locks.has(id))throw new Error('Aguarde a sincronização da produção de vídeos.')
  const operation=Promise.resolve().then(fn);locks.set(id,operation)
  try{return await operation}finally{locks.delete(id)}
}
function currentApproved(id:string,revision:number){
  const p=readPreviewPlan(id)
  if(p.revision!==revision||p.approvedRevision!==revision||automationRunning(p.automation))throw new Error('Aprove a montagem atual antes de produzir vídeos.')
  return p
}
function checkAssets(p:PreviewProject,state:PreviewVideoProduction){
  if(!exists(p.masterPath)||state.scenes.some(s=>s.status!=='skipped'&&!exists(s.framePath)))throw new Error('Música ou frame aprovado ausente no disco.')
}
/** O show tem receita própria, em Full HD. O clipe comum segue a configuração do app. */
const showPreset=(p:PreviewProject)=>p.showId?showOfPreview(p.id)?.preset:undefined
const showVideoModel=(p:PreviewProject)=>p.showId?showOfPreview(p.id)?.videoModel??undefined:undefined
function comfyRecipe(p:PreviewProject){
  const cfg=sqliteComfyStore.getConfig(),preset=showPreset(p)
  if(!preset)return {...cfg,workflow:sqliteComfyStore.getWorkflow()}
  const {mapping,workflow}=getBuiltInComfyWorkflow(preset)
  return {...cfg,workflowPreset:preset,workflowMapping:mapping,cropTo1080p:true,workflow}
}
/** O modelo escolhido na etapa Vídeos (ou na confirmação do show) vale mais que o do lote de imagens. */
function flowSettings(p:PreviewProject){
  const batch=p.flowBatchId?flowVideoRepository.getBatch(p.flowBatchId)?.defaultSettings:undefined
  const chosen=p.videoModel||showVideoModel(p)
  return chosen?{...batch,videoModel:chosen}:batch
}
const flowKey=(settings:object)=>createHash('sha256').update(JSON.stringify([{...DEFAULT_VIDEO_GENERATION_SETTINGS,...settings},flowVideoQueueService.getActiveProviderId()])).digest('hex')
function settingsKeys(p:PreviewProject){
  const cfg=comfyRecipe(p)
  const flow=flowSettings(p)
  // No credentials are persisted in the production plan.
  return {
    comfyPreset:cfg.workflowPreset,
    comfySettingsKey:createHash('sha256').update(JSON.stringify([cfg.workflowPreset,cfg.workflowMapping,cfg.durationPadding,cfg.trimToAudio,cfg.cropTo1080p,cfg.workflow])).digest('hex'),
    flowModel:flow?.videoModel??undefined,
    // O vídeo parte do frame aprovado: trocar o modelo de imagem não muda o que o Flow vai animar.
    flowSettingsKey:flowKey({...flow,imageModel:DEFAULT_VIDEO_GENERATION_SETTINGS.imageModel,imageVariants:DEFAULT_VIDEO_GENERATION_SETTINGS.imageVariants}),
  }
}
function fingerprint(s:PreviewVideoScene,settingsKey?:string){
  // Hash avoids gigantic paths and accounts for the prompt, timing, frame and workflow.
  return createHash('sha256').update(s.fingerprint).update(settingsKey??'').digest('hex')
}
function flowDurations(p:PreviewProject){
  const settings=flowSettings(p)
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
    // Reaplica motor e texto atuais em cenas pendentes/falhas para nunca enviar prompt vencido (ex.: câmera ou figurino antigo).
    if(!next||(next.engine===s.engine&&next.prompt===s.prompt))continue
    s.engine=next.engine;s.prompt=next.prompt
    s.fingerprint=fingerprint(next,next.engine==='comfy'?state.comfySettingsKey:state.flowSettingsKey)
    changed=true
  }
  return changed
}
/** O plano passa a valer para o modelo escolhido agora. Só as cenas que faltam usam o novo: vídeo pronto continua pronto. */
function adoptSettings(p:PreviewProject,state:PreviewVideoProduction,keys:ReturnType<typeof settingsKeys>,withComfy:boolean){
  const former={comfy:state.comfySettingsKey,flow:state.flowSettingsKey}
  const next={comfy:withComfy?keys.comfySettingsKey:former.comfy,flow:keys.flowSettingsKey}
  if(former.comfy===next.comfy&&former.flow===next.flow)return false
  const plan=()=>new Map(planPreviewVideos(p,state.comfyPreset).scenes.map(s=>[s.sceneId,s]))
  const before=plan()
  if(withComfy)state.comfyPreset=keys.comfyPreset
  const after=plan()
  for(const s of state.scenes){
    const old=before.get(s.sceneId),fresh=after.get(s.sceneId)
    if(!old||!fresh||fresh.engine!==s.engine)continue
    if(['waiting','failed'].includes(s.status)||s.fingerprint===fingerprint(old,former[s.engine]))s.fingerprint=fingerprint(fresh,next[s.engine])
  }
  state.comfySettingsKey=next.comfy;state.flowSettingsKey=next.flow
  return true
}
export async function preparePreviewVideos(id:string,revision:number){
  return exclusive(id,async()=>{
    const p=currentApproved(id,revision),old=read(id),keys=settingsKeys(p)
    // Até a 2.0.180 a chave incluía o modelo de imagem. Com a mesma configuração, o plano salvo continua valendo.
    const migrated=Boolean(old&&old.flowSettingsKey===flowKey(flowSettings(p)??{})&&adoptSettings(p,old,keys,false))
    if(old?.revision===revision&&old.comfySettingsKey===keys.comfySettingsKey&&old.flowSettingsKey===keys.flowSettingsKey){
      const changed=alignEngines(p,old)
      checkAssets(p,old)
      return changed||migrated?write(old):old
    }
    if(old?.batch||old?.status==='running'||old?.status==='uncertain')throw new Error('Resolva ou encerre o lote anterior antes de preparar outra revisão.')
    const state=Object.assign(planPreviewVideos(p,keys.comfyPreset),keys)
    if(old?.revision===revision)state.deliveryNumber=old.deliveryNumber+1
    // Texto reescrito pelo Atlas não é mudança do usuário: o vídeo pronto continua valendo, sem gerar de novo.
    const sameAsBefore=(x:PreviewVideoScene,s:PreviewVideoScene)=>x.engine==='comfy'&&s.engine==='comfy'&&old?.comfySettingsKey===keys.comfySettingsKey&&x.track===s.track&&x.start===s.start&&x.end===s.end&&x.framePath===s.framePath&&sameSceneInFormerPrompt(p,x.prompt,p.scenes.find(v=>v.id===s.sceneId)!)
    // Reuse only exact unchanged generated inputs with verified files from the old revision.
    for(const s of state.scenes){
      s.fingerprint=fingerprint(s,s.engine==='comfy'?keys.comfySettingsKey:keys.flowSettingsKey)
      const previous=old?.scenes.find(x=>x.sceneId===s.sceneId&&x.status==='ready'&&x.video&&exists(x.video.path)&&(x.fingerprint===s.fingerprint||sameAsBefore(x,s)))
      if(previous&&s.status==='waiting'){s.status='ready';s.video=previous.video;s.prompt=previous.prompt}
      const otherEngine=old?.scenes.find(x=>x.sceneId===s.sceneId&&x.engine!==s.engine&&x.status==='ready'&&x.video&&exists(x.video.path)&&x.start===s.start&&x.end===s.end&&x.framePath===s.framePath&&(old.revision===revision||x.prompt===s.prompt))
      if(otherEngine&&s.status==='waiting')Object.assign(s,{status:'ready',video:otherEngine.video,engine:otherEngine.engine,fingerprint:otherEngine.fingerprint,prompt:otherEngine.prompt})
    }
    checkAssets(p,state)
    if(old)archive(old)
    return write(state)
  })
}
/** O Flow tem duração máxima. Numa cena maior, o vídeo inteiro vira câmera lenta e ocupa a cena toda. */
async function stretchVideo(source:string,target:string,from:number,to:number){
  // A folga cobre o último quadro, que o filtro não completa.
  const slower=((to+.15)/from).toFixed(5)
  await runFfmpeg(['-y','-i',source,'-an','-vf',`setpts=${slower}*PTS,framerate=fps=24,format=yuv420p`,'-c:v','libx264','-preset','fast','-crf','14','-movflags','+faststart',target],300_000)
}
/** `asked` é a duração pedida ao Flow: só estica quando ele entregou o que foi pedido. */
async function saveVideo(state:PreviewVideoProduction,s:PreviewVideoScene,source:string,asked?:number|null){
  if(!exists(source))throw new Error('O provedor não entregou um arquivo de vídeo válido.')
  let probe=await probeEditorMedia(source)
  const length=s.end-s.start
  const stretch=Boolean(asked&&length>asked+1e-6&&probe.kind==='video'&&probe.duration+.3>=asked&&probe.duration<length)
  let stretched:string|undefined
  if(stretch){
    fs.mkdirSync(root(state.previewId),{recursive:true})
    stretched=path.join(root(state.previewId),`esticado-${randomUUID()}.mp4`)
  }
  try{
    if(stretched){await stretchVideo(source,stretched,probe.duration,length);source=stretched;probe=await probeEditorMedia(source)}
    keepVideo(state,s,source,probe)
  }finally{if(stretched)fs.rmSync(stretched,{force:true})}
}
function keepVideo(state:PreviewVideoProduction,s:PreviewVideoScene,source:string,probe:Awaited<ReturnType<typeof probeEditorMedia>>){
  if(probe.kind!=='video'||probe.width<=0||probe.height<=0||!Number.isFinite(probe.duration)||probe.duration+0.05<s.end-s.start)throw new Error('Vídeo inválido ou curto demais para ocupar a cena sem perder sincronismo.')
  const directory=path.join(root(state.previewId),'revision-'+state.revision,'videos')
  fs.mkdirSync(directory,{recursive:true})
  const target=path.join(directory,`${s.number}-${randomUUID()}${path.extname(source)}`)
  fs.copyFileSync(source,target)
  if(s.video)(s.previousVideos??=[]).push(s.video)
  s.video={path:target,url:toAtlasMediaUrl(target),duration:probe.duration,width:probe.width,height:probe.height,fps:probe.fps}
  s.status='ready';delete s.error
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
/** O encerramento da GPU continua depois do lote: lê a situação atual sem afirmar que desligou antes da confirmação. */
function refreshComfyGpu(state:PreviewVideoProduction){
  delete state.comfyGpu
  const id=state.comfyBatchId
  if(!id||state.batch?.engine==='comfy')return
  try{
    const setup=sqliteComfyStore.getBatchSetup?.(id)
    if(setup?.podReleased||setup?.managedRunpod&&!setup.baseUrl){state.comfyGpu={off:true};return}
    const closing=sqliteComfyStore.readManualPodCleanup().some(e=>e.batchId===id&&e.attempts===0)
    const note=closing?'A GPU desliga em 1 minuto.':comfyQueueService.view(id)?.batch.lastError
    state.comfyGpu={off:false,...(note?{message:note}:{})}
  }catch{/* sem dados do lote, a tela só não fala da GPU */}
}
async function refresh(state:PreviewVideoProduction){
  const batch=state.batch
  refreshComfyGpu(state)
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
        try{await saveVideo(state,s,result?.filePath??'',r.settings?.durationSec)}catch(e){s.status='failed';s.error=message(e)}
      }else if(r.status==='failed'||r.status==='cancelled'){s.status='failed';s.error=r.errorMessage??'Geração encerrada.'}
      else{s.status=['generating_video','generating_image'].includes(r.status)?'running':'queued';settled=false}
    }
    if(remote.status==='paused'&&state.status==='running'){state.status='paused';stopSession(state.previewId)}
    if(remote.status==='running')settled=false
  }
  if(settled){
    delete state.batch;delete state.comfyProgress
    if(batch.engine==='comfy'){state.comfyBatchId=batch.id;refreshComfyGpu(state)}
  }
  if(state.status==='uncertain'){
    stopSession(state.previewId)
    if(!state.batch&&!state.scenes.some(s=>s.status==='uncertain')){state.status='paused';delete state.error}
  }
  write(state)
}
async function startComfy(p:PreviewProject,state:PreviewVideoProduction,targets:PreviewVideoScene[]){
  const dir=path.join(root(p.id),'revision-'+state.revision,'comfy-'+randomUUID(),'lipsync')
  await comfyQueueService.refreshServer()
  const cfg=comfyRecipe(p),preset=showPreset(p),plans=[]
  if(!cfg.workflow||!cfg.workflowMapping)throw new Error('Selecione e configure o workflow do ComfyUI antes de gerar.')
  if(cfg.lipsyncRunpodAutomatic){
    if(!cfg.hasRunpodApiKey)throw new Error('Salve a chave RunPod nas Configurações para usar GPU automática.')
    if(cfg.workflowPreset==='custom')throw new Error('GPU automática é compatível com os presets LTX-2.3 oficiais. Use URL manual para workflow personalizado.')
  }else if(!cfg.baseUrl){
    throw new Error('Configure a URL do ComfyUI ou a GPU automática RunPod.')
  }
  fs.mkdirSync(dir,{recursive:true})
  for(const s of targets){
    const audio=path.join(dir,`audio-${s.number}.wav`)
    await runFfmpeg(['-y','-ss',s.start.toFixed(6),'-i',p.masterPath,'-t',(s.end-s.start).toFixed(6),'-vn','-c:a','pcm_s16le',audio])
    plans.push({refId:s.sceneId,sceneNumber:s.number,imagePath:s.framePath,audioPath:audio,prompt:s.prompt,duration:comfyDurationSeconds(s.end-s.start,Math.max(1,cfg.durationPadding))!})
  }
  currentApproved(p.id,state.revision)
  if(!sessions.has(p.id))throw new Error('Produção pausada antes do envio.')
  state.batch={engine:'comfy',token:randomUUID(),sceneIds:targets.map(s=>s.sceneId),location:dir}
  write(state)
  let view:ComfyBatchView
  try{
    // Null source ID keeps existing Live Director and editor ingestion untouched.
    view=comfyQueueService.startBatch({projectId:null,outputDir:dir,scenes:plans,reuseExistingOutputs:false,queueSizeLimit:3,...(preset?{preset}:{})})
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
  const chosenModel=p.videoModel||showVideoModel(p)||undefined
  const cfg={...DEFAULT_VIDEO_GENERATION_SETTINGS,...frameBatch.defaultSettings,...(chosenModel?{videoModel:chosenModel}:{}),aspectRatio:'16:9' as const,imageVariants:1}
  const provider=flowVideoQueueService.getActiveProvider()
  if(provider.isMock)throw new Error('Selecione um provedor Flow real para produzir vídeos.')
  let caps=await (provider.capabilitiesForDispatch?.()??provider.capabilities())
  if(!caps.connected||!caps.authenticated||!caps.imageToVideo.supported)throw new Error(caps.authHint||'O Flow não está pronto para animar imagens.')
  let accountVideos=resolveAccountFlowVideoModels(caps)
  if(accountVideos.models.length===0&&typeof provider.capabilities==='function'){
    caps=await provider.capabilities({probeMode:'quick',forceRefresh:true})
    if(!caps.connected||!caps.authenticated||!caps.imageToVideo.supported)throw new Error(caps.authHint||'O Flow não está pronto para animar imagens.')
    accountVideos=resolveAccountFlowVideoModels(caps)
  }
  const model=cfg.videoModel
    ? findAccountFlowVideoModel(cfg.videoModel,accountVideos.models)
    : defaultFlowAnimationModel(accountVideos.models)
  if(!model)throw new Error(
    accountVideos.models.length===0
      ? 'Não foi possível confirmar os modelos de vídeo da sua conta Google Flow agora. Conecte o Google Flow e escolha um modelo na etapa Vídeos.'
      : cfg.videoModel
        ? `O Flow não oferece "${cfg.videoModel}" nesta conta agora. Escolha outro modelo no alto da tela e clique em "Continuar".`
        : 'O Flow não oferece nenhum modelo de vídeo nesta conta agora.',
  )
  state.flowModel=model.id
  const durations=model.durations?.length?model.durations:flowDurations(p)
  // Cena maior que o limite do modelo: gera o máximo e o vídeo é esticado quando chega.
  const durationByScene=new Map(targets.map(s=>[s.sceneId,[...durations].sort((a,b)=>a-b).find(d=>d+1e-6>=s.end-s.start)??Math.max(...durations)]))
  currentApproved(p.id,state.revision)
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
      settings:{...cfg,videoModel:model.id,durationSec:durationByScene.get(s.sceneId)}})
    const scene=created?.scenes.find(x=>!before.has(x.id));if(!scene)throw new Error('Não foi possível criar a cena de vídeo no Flow.')
    state.batch.flowSceneIds![s.sceneId]=scene.id
    write(state)
  }
  currentApproved(p.id,state.revision)
  if(!sessions.has(p.id))throw new Error('Produção pausada antes do envio.')
  await flowVideoQueueService.startBatch(batch.id,{confirmedPaidRun:true,bulk:true})
  for(const s of targets)s.status='queued'
  write(state)
}
const visibleScenes=(state:PreviewVideoProduction)=>state.scenes.filter(s=>s.status!=='skipped')
const readyScenes=(state:PreviewVideoProduction)=>state.scenes.filter(s=>s.status==='ready'&&s.video&&exists(s.video.path))
const editorName=(p:PreviewProject,state:PreviewVideoProduction)=>`Atlas Preview · ${p.name} · ${p.id.slice(0,8)} R${state.revision} V${state.deliveryNumber}`

/** Acrescenta clipes sem mexer nos que já existem; para cenas refeitas no mesmo lote, atualiza a mídia no lugar. */
function appendClips(timeline:EditorTimeline,incoming:EditorClip[],tracks:EditorTimeline['tracks'],replaceIds?:ReadonlySet<string>):EditorTimeline{
  const next={...timeline,tracks:[...timeline.tracks],clips:[...timeline.clips]}
  const end=(c:EditorClip)=>c.start+c.outPoint-c.inPoint
  for(const c of incoming){
    const existingIndex=next.clips.findIndex(x=>x.id===c.id)
    if(existingIndex>=0){
      if(replaceIds?.has(c.id)){
        const prev=next.clips[existingIndex]!
        next.clips[existingIndex]={...prev,assetId:c.assetId,sourceDuration:c.sourceDuration}
      }
      continue
    }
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
  if(p.showId)throw new Error('As músicas do show vão juntas para o Editor. Use "Montar o show".')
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
    currentApproved(p.id,state.revision)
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
    const replaceIds=new Set(state.editorReplaceSceneIds??[])
    let timeline:EditorTimeline
    if(first){
      timeline=addPreviewCaptions({...data.timeline,clips,tracks:[CAPTION_TRACK,...data.timeline.tracks]},p.captions,p.duration)
    }else timeline=appendClips(current.timeline,clips,data.timeline.tracks,replaceIds)
    const original=first?timeline:appendClips(editorRepository.getAiOriginalTimeline(editor.id)??current.timeline,clips,data.timeline.tracks,replaceIds)
    const updated=editorRepository.updateProject(editor.id,{timeline,expectedVersion:current.timelineVersion})
    if(!updated)throw new Error('Não foi possível salvar a timeline no Editor.')
    editorRepository.recordAiAssembledTimeline(editor.id,original,{preserveExistingOriginal:false,resetManualEdits:!current.hasManualEdits})
    state.editorSceneIds=[...sent,...included]
    const remainingReplace=(state.editorReplaceSceneIds??[]).filter(x=>!included.has(x))
    if(remainingReplace.length)state.editorReplaceSceneIds=remainingReplace
    else delete state.editorReplaceSceneIds
    const allReplaced=!first&&fresh.every(s=>replaceIds.has(s.sceneId))
    onDelivered?.({projectId:editor.id,message:first?'Montagem criada com as cenas prontas do Atlas Preview.':allReplaced?`${fresh.length} ${fresh.length===1?'cena refeita atualizada':'cenas refeitas atualizadas'} na timeline.`:`${fresh.length} ${fresh.length===1?'cena nova':'cenas novas'} do Atlas Preview na timeline.`})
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
    const p=currentApproved(id,state.revision)
    if(!p.showId)await deliverProgress(state)
    if(state.batch)return state
    if(state.scenes.some(s=>s.status==='uncertain')){state.status='uncertain';stopSession(id);return write(state)}
    const {only}=state,waiting=state.scenes.filter(s=>s.status==='waiting'&&(!only||only.includes(s.sceneId)))
    // One engine at a time, so the two queues never double the configured concurrency.
    if(waiting.length){
      checkAssets(p,state)
      const keys=settingsKeys(p)
      if(waiting.some(s=>s.engine==='comfy')&&state.comfySettingsKey!==keys.comfySettingsKey)
        throw new Error('O modelo do LipSync mudou. '+(p.showId?'Gere de novo pelo botão do show.':'Confira o modelo no alto da tela e clique em "Continuar".'))
      if(waiting.some(s=>s.engine==='flow')&&state.flowSettingsKey!==keys.flowSettingsKey)
        throw new Error('O modelo de vídeo do Flow mudou. Confira o modelo no alto da tela e clique em "Continuar".')
      const engine=waiting.some(s=>s.engine==='comfy')?'comfy':'flow'
      const targets=waiting.filter(s=>s.engine===engine)
      if(engine==='comfy')await startComfy(p,state,targets)
      else await startFlow(p,state,targets)
      return state
    }
    // Pedido parcial do show: as outras cenas esperam a confirmação delas.
    if(only){delete state.only;if(state.scenes.some(s=>s.status==='waiting')){state.status='paused';stopSession(id);return write(state)}}
    if(state.scenes.some(s=>s.status==='failed')){state.status='failed';stopSession(id);return write(state)}
    if(!p.showId)await deliver(p,state)
    if(!p.showId&&!state.delivered)throw new Error('Há vídeo pronto sem arquivo no disco. Regenere a cena antes de concluir.')
    state.status='complete';stopSession(id);return write(state)
  }catch(e){
    state.error=message(e)
    if(state.batch&&!state.batch.id)state.status='uncertain'
    else{pauseProvider(state);state.status='paused'}
    stopSession(id);return write(state)
  }
}
let onSettled:((id:string)=>void)|null=null
/** Avisa quando a produção de uma montagem para, por qualquer motivo. */
export function onShowVideosSettled(listener:typeof onSettled){onSettled=listener}
function schedule(id:string){
  sessions.add(id)
  if(!timer){timer=setInterval(()=>{
    for(const id of sessions)if(!locks.has(id))void exclusive(id,()=>advance(id)).catch(()=>stopSession(id)).finally(()=>{if(!sessions.has(id))onSettled?.(id)})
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
    const state=read(id);if(!state)return null
    await refresh(state)
    if(!sessions.has(id)&&!state.batch){
      // Montagem mudou ou perdeu a aprovação: o plano antigo fica só para consulta.
      try{if(alignEngines(currentApproved(id,state.revision),state))write(state)}catch{/* consulta apenas */}
    }
    if(state.status==='running'&&!sessions.has(id)){pauseProvider(state);state.status='paused';write(state)}
    return state
  })
}
/** Duas músicas do mesmo show nunca disputam a placa. */
function assertShowIdle(p:PreviewProject,proof:boolean){
  const show=p.showId?showOfPreview(p.id):null
  if(show&&!proof&&show.proof?.status!=='approved')throw new Error('Veja a prova antes de gerar o show.')
  const other=show?.songs.find(id=>id!==p.id&&videoRun(id))
  if(other)throw new Error(`Espere os vídeos de "${readPreviewPlan(other).name}" terminarem.`)
}
/** A receita do show mudou depois da prova: o que já foi feito continua valendo. */
export async function adoptShowPreset(id:string,replace?:{sceneId:string;video:PreviewVideoFile}){
  return exclusive(id,async()=>{
    const state=read(id);if(!state)return null
    if(state.batch||sessions.has(id))throw new Error('Espere a prova terminar.')
    const p=currentApproved(id,state.revision),{comfyPreset,comfySettingsKey}=settingsKeys(p)
    Object.assign(state,{comfyPreset,comfySettingsKey})
    const planned=new Map(planPreviewVideos(p,comfyPreset).scenes.map(s=>[s.sceneId,s]))
    for(const s of state.scenes){
      const next=planned.get(s.sceneId)
      if(s.engine!=='comfy'||next?.engine!=='comfy')continue
      s.prompt=next.prompt;s.fingerprint=fingerprint(next,comfySettingsKey)
      if(s.sceneId===replace?.sceneId){if(s.video)(s.previousVideos??=[]).push(s.video);s.video=replace.video;s.status='ready';delete s.error}
    }
    return write(state)
  })
}
/** `only`: gera apenas estas cenas e para; é a prova do show. */
export async function controlPreviewVideos(id:string,revision:number,action:PreviewVideoAction,confirmed:boolean,sceneId?:string,only?:string[]){
  if(action==='pause'||action==='cancel'||action==='requeue'){
    const current=read(id)
    if(current?.revision===revision){
      if(action!=='requeue')stopSession(id)
      await locks.get(id)?.catch(()=>undefined)
    }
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
    if(action==='requeue'){
      if(!confirmed)throw new Error('Autorize o reenvio desta cena no ComfyUI em andamento.')
      if(!sceneId)throw new Error('Escolha uma cena de LipSync para gerar de novo.')
      if(state.status!=='running'||state.batch?.engine!=='comfy'||!state.batch.id){
        throw new Error('Só é possível colocar na fila enquanto o ComfyUI estiver rodando este clipe.')
      }
      if(state.only&&!state.only.includes(sceneId))throw new Error('Esta cena não faz parte do lote atual.')
      const s=state.scenes.find(x=>x.sceneId===sceneId)
      if(!s||s.engine!=='comfy'||s.status==='skipped')throw new Error('Esta cena não usa o ComfyUI.')
      if(s.status!=='ready'&&s.status!=='failed')throw new Error('Esta cena já está na fila do ComfyUI.')
      if(!exists(p.masterPath)||!exists(s.framePath))throw new Error('Música ou frame aprovado ausente no disco.')
      const currentView=comfyQueueService.view(state.batch.id)
      if(!currentView||currentView.batch.status!=='running'){
        throw new Error('O ComfyUI não está mais rodando este lote. Só é possível reenviar para o final da fila enquanto ele gera.')
      }
      const cfg=comfyRecipe(p)
      const duration=comfyDurationSeconds(s.end-s.start,Math.max(1,cfg.durationPadding))
      if(!duration)throw new Error('Duração inválida para esta cena no ComfyUI.')
      const existingJob=currentView.jobs.find(j=>j.refId===s.sceneId)
      const dir=currentView.batch.outputDir||state.batch.location||path.join(root(p.id),'revision-'+state.revision,'comfy-'+state.batch.id,'lipsync')
      const audio=existingJob?.audioPath&&exists(existingJob.audioPath)?existingJob.audioPath:path.join(dir,`audio-${s.number}.wav`)
      if(!exists(audio)){
        fs.mkdirSync(path.dirname(audio),{recursive:true})
        await runFfmpeg(['-y','-ss',s.start.toFixed(6),'-i',p.masterPath,'-t',(s.end-s.start).toFixed(6),'-vn','-c:a','pcm_s16le',audio])
      }
      const fresh=planPreviewVideos(p,state.comfyPreset).scenes.find(x=>x.sceneId===s.sceneId)
      if(fresh&&fresh.engine==='comfy'){
        s.prompt=fresh.prompt
        s.fingerprint=fingerprint(fresh,state.comfySettingsKey)
      }
      const updatedView=comfyQueueService.requeueJobToEnd(state.batch.id,{
        refId:s.sceneId,
        sceneNumber:s.number,
        imagePath:s.framePath,
        audioPath:audio,
        prompt:s.prompt,
        duration,
      })
      if(!state.batch.sceneIds.includes(s.sceneId))state.batch.sceneIds.push(s.sceneId)
      s.status='queued'
      s.comfyJobStatus='pending'
      delete s.error
      if(state.editorSceneIds?.includes(s.sceneId)){
        state.editorSceneIds=state.editorSceneIds.filter(x=>x!==s.sceneId)
        state.editorReplaceSceneIds=[...new Set([...(state.editorReplaceSceneIds??[]),s.sceneId])]
        state.delivered=false
      }
      attempted.delete(id)
      state.comfyProgress=buildComfyProgress(updatedView)
      write(state)
      schedule(id)
      return state
    }
    if(!confirmed)throw new Error('Autorize custos de GPU/Flow e envio das referências antes de iniciar.')
    if(sessions.has(id))return state
    // Antes da aprovação, da prova só se refazem as cenas dela.
    const proof=action==='retry'&&sceneId&&p.showId?showOfPreview(id)?.proof:undefined
    const proofScene=proof?.status==='review'&&proof.previewId===id&&proof.sceneIds.includes(sceneId!)
    assertShowIdle(p,Boolean(only)||proofScene)
    await refresh(state)
    if(state.status==='uncertain'||state.scenes.some(s=>s.status==='uncertain'))throw new Error('Há uma tarefa incerta; confirme o resultado no provedor antes de reenviar.')
    if(action==='retry'){
      if(state.batch)throw new Error('Aguarde o lote atual terminar.')
      const targets=state.scenes.filter(s=>sceneId?s.sceneId===sceneId&&(s.status==='failed'||s.status==='ready'):s.status==='failed')
      if(!targets.length)throw new Error('Não há cenas elegíveis para regenerar.')
      if(state.delivered||targets.some(s=>state.editorSceneIds?.includes(s.sceneId))){archive(state);state.deliveryNumber++;delete state.editorProjectId;delete state.editorSceneIds;delete state.editorReplaceSceneIds;state.delivered=false}
      attempted.delete(id)
      for(const s of targets){s.status='waiting';delete s.error}
      // No show, as cenas que ainda esperam nunca foram confirmadas: refazer gera só o que a pessoa pediu.
      if(p.showId)only=targets.map(s=>s.sceneId)
    }else if(only)for(const s of state.scenes){if(only.includes(s.sceneId)&&s.status==='failed'){s.status='waiting';delete s.error}}
    else if(state.status==='complete'||state.status==='failed')throw new Error('Use regenerar para as cenas desejadas.')
    // Continuar um pedido parcial do show continua só ele.
    if(only)state.only=only;else if(!p.showId)delete state.only
    // Quem inicia ou continua acabou de confirmar o envio: as cenas que faltam usam o modelo escolhido agora.
    // O show segue a receita da prova, e um lote do ComfyUI já aberto segue com o modelo dele.
    adoptSettings(p,state,settingsKeys(p),!p.showId&&state.batch?.engine!=='comfy')
    alignEngines(p,state)
    checkAssets(p,state)
    if(state.batch?.id){
      if(state.batch.engine==='comfy'){
        // A placa mostrada na confirmação é a que gera, mesmo que o lote tenha começado em outra.
        await comfyQueueService.useCurrentServer(state.batch.id)
        comfyQueueService.resume(state.batch.id)
      }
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
