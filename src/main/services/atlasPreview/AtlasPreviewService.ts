import fs from 'node:fs'
import path from 'node:path'
import { randomUUID,createHash } from 'node:crypto'
import { getUserDataPath } from '../../paths'
import { projectRepository } from '../../repositories/projectRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import { toAtlasMediaUrl } from '../media/localImageUrl'
import { buildWaveform } from '../editor/editorMedia'
import type { EditorWaveform } from '../../../shared/editor/types'
import { probeAudioDuration } from '../audio/audioProbe'
import type { LiveDirectorProjectPlan } from '../../../shared/liveDirector/contracts'
import { getFlowMusicSnapshot,analyzeFlowMusic } from '../flow/FlowMusicPlanService'
import { StageLayoutSchema,toSceneDraft,type PreviewProject,type PreviewCatalog,type PreviewEdit,type PreviewReference,type PreviewScene,type SceneDraft,type StageLayout } from '../../../shared/atlasPreview/contracts'
import { defaultStage,spatialPrompt,projectEntities } from '../../../shared/atlasPreview/stageGeometry'
import { ensureSceneTiming,montageReady,productionManifest } from '../../../shared/atlasPreview/timeline'
import { renderStageGuide } from './stageGuide'

const root=()=>path.join(getUserDataPath(),'atlas-preview')
const safeId=(id:string)=>{if(!/^[a-zA-Z0-9_-]{1,96}$/.test(id))throw new Error('ID de Preview inválido.');return id}
const projectDir=(id:string)=>path.join(root(),safeId(id))
const planFile=(id:string)=>path.join(projectDir(id),'plan.json')
const now=()=>new Date().toISOString()
function canonical(value:unknown):unknown {
  if(Array.isArray(value))return value.map(canonical)
  if(value!==null&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]))
  return value
}
const same=(a:unknown,b:unknown)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b))
const imageExts=new Set(['.png','.jpg','.jpeg','.webp'])
const audioExts=new Set(['.wav','.mp3','.m4a','.aac','.flac','.ogg'])
const active=new Set<string>()
const waveformJobs=new Map<string,Promise<EditorWaveform>>()
function hash(s:string|Buffer){return createHash('sha256').update(s).digest('hex')}
function copyTo(id:string,source:string,kind:'images'|'references'|'audio'):string {
  const stat=fs.statSync(source),ext=path.extname(source).toLowerCase()
  if(!stat.isFile()||stat.size<=0||stat.size>(kind==='audio'?1024*1024*1024:64*1024*1024)||!(kind==='audio'?audioExts:imageExts).has(ext))throw new Error('Arquivo não suportado ou inválido.')
  const dest=path.join(projectDir(id),kind,randomUUID()+ext)
  fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest);return dest
}
function read(id:string):PreviewProject {
  const p=JSON.parse(fs.readFileSync(planFile(id),'utf8')) as PreviewProject
  if(p.schemaVersion!==1||p.id!==id)throw new Error('Projeto Preview inválido.')
  return p
}
function save(p:PreviewProject,bump=false):PreviewProject {
  if(bump){p.revision++;p.approvedRevision=null}
  p.updatedAt=now()
  const target=planFile(p.id);fs.mkdirSync(path.dirname(target),{recursive:true})
  const tmp=target+'.'+randomUUID()+'.tmp';fs.writeFileSync(tmp,JSON.stringify(p,null,2));fs.renameSync(tmp,target)
  return p
}
function checkRevision(p:PreviewProject,expected:number) {if(p.revision!==expected)throw new Error('A montagem mudou. Reabra os dados antes de aplicar a alteração.')}
function addReference(p:PreviewProject,source:string,name:string,role:PreviewReference['role']):PreviewReference{
  const copy=copyTo(p.id,source,'references')
  const r={id:randomUUID(),name,role,path:copy,url:toAtlasMediaUrl(copy)}
  p.references.push(r);return r
}
function stage(p:PreviewProject,id:string){const l=p.layouts.find(a=>a.id===id);if(!l)throw new Error('StageSheet não encontrado.');return l}
function validateLayout(p:PreviewProject,l:StageLayout){
  const seen=new Set<string>(),refs=new Set(p.references.map(r=>r.id))
  for(const e of [...l.entities,...l.cameras]){if(seen.has(e.id))throw new Error('IDs duplicados no StageSheet.');seen.add(e.id)}
  for(const e of l.entities)for(const r of e.referenceIds)if(!refs.has(r))throw new Error('Referência não pertence ao Preview.')
  for(const c of l.cameras){
    if(c.photoRefId&&!refs.has(c.photoRefId))throw new Error('Referência de câmera desconhecida.')
    if(Math.hypot(c.target.x-c.position.x,c.target.y-c.position.y,c.target.z-c.position.z)<.08)throw new Error('A câmera precisa apontar para um alvo distinto.')
  }
  if(l.backdropRefId&&!refs.has(l.backdropRefId))throw new Error('Referência de cenário desconhecida.')
}
function validateScene(p:PreviewProject,d:SceneDraft,excludeId?:string) {
  ensureSceneTiming(d,p.duration)
  const l=stage(p,d.layoutId)
  if(!l.cameras.some(c=>c.id===d.cameraId))throw new Error('Escolha uma câmera do StageSheet.')
  if(d.referenceIds.some(id=>!p.references.some(r=>r.id===id)))throw new Error('Referência inválida.')
  if(p.scenes.some(s=>s.id!==excludeId&&s.track===d.track&&s.start<d.end-.0001&&s.end>d.start+.0001))throw new Error('Há outra cena nessa faixa e intervalo. Ajuste o tempo ou a faixa.')
}
function makeScene(d:SceneDraft):PreviewScene{return {...d,id:randomUUID(),inputRevision:1,images:[],chosenImageId:null,generation:null}}
export function catalogPreview():PreviewCatalog {
  const previews:PreviewCatalog['previews']=[]
  if(fs.existsSync(root()))for(const e of fs.readdirSync(root(),{withFileTypes:true}))if(e.isDirectory()){
    try{const p=read(e.name);previews.push({id:p.id,name:p.name,channelName:p.channelName,duration:p.duration,updatedAt:p.updatedAt,approvedRevision:p.approvedRevision})}catch{/* isolated incomplete project */}
  }
  return {previews:previews.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),sources:projectRepository.list({workspace:'music'}).flatMap(p=>{
    const tracks=musicRepository.list({projectId:p.id}).map(t=>({id:t.id,name:t.name,duration:t.duration}))
    return tracks.length?[{id:p.id,name:p.name,channelName:p.channelName??null,tracks}]:[]
  })}
}
export async function createPreview(input:{projectId:string;trackId:string;mode:PreviewProject['mode'];importLive:boolean}):Promise<PreviewProject>{
  const source=projectRepository.get(input.projectId),track=musicRepository.get(input.trackId)
  if(!source||source.workspace==='flow'||!track||track.projectId!==source.id)throw new Error('Escolha música e projeto válidos.')
  const duration=await probeAudioDuration(track.originalPath)
  if(!duration||duration<=0)throw new Error('Não foi possível medir a música original.')
  const id=randomUUID()
  const cast=readArtistCastForChannel(source.channelId)
  let live:LiveDirectorProjectPlan|null=null
  if(input.importLive){
    const f=path.join(getUserDataPath(),'live-director',safeId(source.id)+'.json')
    if(!fs.existsSync(f))throw new Error('Não existe um plano salvo no Live Director para essa música.')
    live=JSON.parse(fs.readFileSync(f,'utf8')) as LiveDirectorProjectPlan
    if(live.schemaVersion!==1||live.projectId!==source.id||live.trackId!==track.id||!live.direction)throw new Error('A direção do Live Director não pertence a esta faixa.')
  }
  const masterPath=copyTo(id,track.originalPath,'audio')
  const second=live?.secondaryChannelId?readArtistCastForChannel(live.secondaryChannelId):null
  const layout=defaultStage(randomUUID,[cast?.stageName??source.channelName??'Cantor',...(second?[second.stageName]:[])],cast?.bandMembers??[])
  const p:PreviewProject={schemaVersion:1,id,sourceProjectId:source.id,trackId:track.id,name:source.name+' · '+track.name,channelName:source.channelName??null,masterPath,masterUrl:toAtlasMediaUrl(masterPath),duration,mode:input.mode,revision:1,layoutId:layout.id,layouts:[layout],references:[],scenes:[],approvedRevision:null,flowProjectId:null,flowBatchId:null,createdAt:now(),updatedAt:now()}
  const addIf=(f:string|null|undefined,n:string,r:PreviewReference['role'])=>f&&fs.existsSync(f)?addReference(p,f,n,r):null
  const mainRef=addIf(cast?.characterSheetPath??cast?.primaryPhotoPath,'CharacterSheet · '+(cast?.stageName??'Cantor'),'singer')
  if(mainRef)layout.entities[0].referenceIds.push(mainRef.id)
  if(second){const r=addIf(second.characterSheetPath??second.primaryPhotoPath,'CharacterSheet · '+second.stageName,'singer');if(r)layout.entities[1].referenceIds.push(r.id)}
  const bandRef=addIf(cast?.bandSheetPath,'BandSheet','band')
  if(bandRef)for(const e of layout.entities.filter(e=>e.kind==='musician'))e.referenceIds.push(bandRef.id)
  if(live?.direction){
    const refs=new Map<string,string>()
    for(const r of live.references.filter(r=>r.approved&&r.filePath)){
      const role=r.role.includes('stage')?'stage':r.role.includes('band')?'band':r.role.includes('singer')?'singer':'object'
      const next=addIf(r.filePath,r.label,role);if(next){refs.set(r.id,next.id);if(role==='stage'&&!layout.backdropRefId)layout.backdropRefId=next.id}
    }
    const importScene=(d:SceneDraft,frame:string|null|undefined,approved:boolean)=>{
      // Source is copied read-only; the spatial camera mapping is an editable initial proposal.
      if(d.end>duration+.05||d.end<=d.start)throw new Error('Há cortes do Live Director fora da duração da música. Revise o plano original antes de copiá-lo.')
      d.end=Math.min(d.end,duration)
      validateScene(p,d)
      const s=makeScene(d)
      if(frame&&fs.existsSync(frame)){const f=copyTo(id,frame,'images');const image={id:randomUUID(),path:f,url:toAtlasMediaUrl(f),inputRevision:1,createdAt:now()};s.images.push(image);if(approved)s.chosenImageId=image.id}
      p.scenes.push(s)
    }
    for(const scene of live.direction.layerA)importScene({track:scene.requiresLipSync?'singer':'band',title:'Corte '+scene.cutNumber,start:scene.startSec,end:scene.endSec,imagePrompt:scene.imagePrompt,videoPrompt:scene.videoPrompt,engine:'comfy',layoutId:layout.id,cameraId:layout.cameras[Math.max(0,Number(scene.cameraId?.match(/\d+/)?.[0]??1)-1)%layout.cameras.length].id,referenceIds:scene.referenceIds.flatMap(id=>refs.get(id)??[]),motion:[],locked:false},scene.frameImagePath,scene.approved)
    for(const scene of live.direction.layerB){
      const preferred=scene.kind.includes('audience')||scene.kind==='fan_reaction'?'audience':/guitar|band|instrument|drum/.test(scene.kind)?'band':'broll'
      // The inherited base performance may occupy the band track. Preserve the overlay instead of dropping a shot.
      const free=(track:SceneDraft['track'])=>!p.scenes.some(s=>s.track===track&&s.start<scene.endSec-.0001&&s.end>scene.startSec+.0001)
      const track=free(preferred)?preferred:free('broll')?'broll':free('audience')?'audience':free('band')?'band':null
      if(!track)throw new Error('O Live Director contém sobreposições além das quatro faixas disponíveis. Copie o material manualmente.')
      importScene({track,title:scene.title,start:scene.startSec,end:scene.endSec,imagePrompt:scene.imagePrompt,videoPrompt:scene.videoPrompt,engine:scene.engine==='atlas_flow'?'flow':'comfy',layoutId:layout.id,cameraId:layout.cameras[scene.kind.includes('audience')?3:0].id,referenceIds:scene.referenceIds.flatMap(id=>refs.get(id)??[]),motion:[],locked:false},scene.frameImagePath,scene.approved)
    }
  }
  return save(p)
}
/** Reuses the editor's PCM analysis, without registering assets in the editor database. */
export async function previewWaveform(id:string):Promise<EditorWaveform>{
  const existing=waveformJobs.get(id);if(existing)return existing
  const p=read(id),dir=path.join(projectDir(id),'waveform')
  const job=(async()=>{
    fs.mkdirSync(dir,{recursive:true})
    const cached=path.join(dir,'waveform.json')
    const file=fs.existsSync(cached)?cached:await buildWaveform(p.masterPath,dir)
    const result=JSON.parse(fs.readFileSync(file,'utf8')) as EditorWaveform
    if(!Array.isArray(result.peaks)||!Number.isFinite(result.peaksPerSecond)||result.peaksPerSecond<=0)throw new Error('Forma de onda indisponível.')
    return result
  })()
  waveformJobs.set(id,job)
  try{return await job}finally{waveformJobs.delete(id)}
}
export function syncPreview(id:string):PreviewProject{
  const p=read(id);let changed=false
  for(const s of p.scenes){
    const g=s.generation;if(!g||!p.flowProjectId)continue
    const remote=flowVideoRepository.getScene(g.flowSceneId)
    if(!remote||remote.projectId!==p.flowProjectId||remote.mode!=='image_only'||remote.batchId!==p.flowBatchId)continue
    for(const a of remote.assets.filter(a=>a.kind==='generated_image'&&a.approvalStatus!=='rejected')){
      if(s.images.some(i=>i.flowAssetId===a.id)||!fs.existsSync(a.filePath))continue
      try{const f=copyTo(p.id,a.filePath,'images');s.images.push({id:randomUUID(),path:f,url:toAtlasMediaUrl(f),inputRevision:g.inputRevision,flowSceneId:remote.id,flowAssetId:a.id,createdAt:now()});changed=true}catch{/* incomplete download, retry on next read */}
    }
    const jobs=remote.jobs.filter(j=>j.step==='image'),last=jobs.at(-1)
    const status:typeof g.status=last?.reconciliationRequired||remote.status==='paused'?'uncertain':remote.status==='generating_image'||jobs.some(j=>j.status==='running')?'running':remote.status==='queued'||jobs.some(j=>j.status==='queued')?'queued':s.images.some(i=>i.flowSceneId===remote.id)?'ready':remote.status==='cancelled'||last?.status==='cancelled'?'cancelled':remote.status==='failed'||last?.status==='failed'?'failed':g.status
    if(status!==g.status||((remote.errorMessage!=null||!['failed','uncertain'].includes(status))&&(g.error??null)!==(remote.errorMessage??null))){g.status=status;g.error=remote.errorMessage??(['failed','uncertain'].includes(status)?g.error:undefined);changed=true}
  }
  return changed?save(p):p
}
export async function patchPreview(id:string,expected:number,op:PreviewEdit):Promise<PreviewProject>{
  if(active.has(id))throw new Error('Aguarde a preparação da geração terminar.')
  const p=syncPreview(id);checkRevision(p,expected)
  if(op.kind==='layout'){
    const old=stage(p,p.layoutId)
    const draft=StageLayoutSchema.parse({...op.layout,id:old.id})
    if(same(draft,old))return p
    const next={...draft,id:randomUUID()}
    validateLayout(p,next)
    for(const e of [...old.entities,...old.cameras].filter(e=>e.locked)){
      const candidate=[...next.entities,...next.cameras].find(x=>x.id===e.id)
      if(!candidate || !same({...candidate,locked:true},e))throw new Error('Destrave o item antes de movê-lo.')
    }
    p.layouts.push(next);p.layoutId=next.id
    if(op.applyToUnlocked)for(const s of p.scenes.filter(s=>!s.locked)){
      if(!next.cameras.some(c=>c.id===s.cameraId))continue
      s.layoutId=next.id;s.inputRevision++
    }
  }else if(op.kind==='addScene'){
    validateScene(p,op.scene);p.scenes.push(makeScene(op.scene))
  }else if(op.kind==='updateScene'){
    const s=p.scenes.find(s=>s.id===op.sceneId);if(!s)throw new Error('Cena não encontrada.')
    const draft=toSceneDraft(s)
    if(s.locked&&!same({...draft,locked:false},op.scene))throw new Error('Destrave a cena antes de editar.')
    validateScene(p,op.scene,s.id)
    const visual=(d:SceneDraft)=>({track:d.track,imagePrompt:d.imagePrompt,layoutId:d.layoutId,cameraId:d.cameraId,referenceIds:d.referenceIds})
    const changed=!same(visual(draft),visual(op.scene))
    Object.assign(s,op.scene);if(changed)s.inputRevision++
  }else if(op.kind==='deleteScene'){
    const s=p.scenes.find(s=>s.id===op.sceneId)
    if(!s||s.locked||s.generation?.status==='running'||s.generation?.status==='queued'||s.generation?.status==='uncertain')throw new Error('Destrave a cena e aguarde a geração terminar.')
    p.scenes=p.scenes.filter(s=>s.id!==op.sceneId)
  }else if(op.kind==='selectImage'){
    const s=p.scenes.find(s=>s.id===op.sceneId),image=s?.images.find(i=>i.id===op.imageId)
    if(!s||!image||s.locked||image.inputRevision!==s.inputRevision)throw new Error('Escolha uma imagem da revisão atual e destrave a cena.')
    if(image.flowSceneId&&image.flowAssetId){const remote=flowVideoRepository.getScene(image.flowSceneId);if(remote?.projectId!==p.flowProjectId||remote.mode!=='image_only'||remote.batchId!==p.flowBatchId||!remote.assets.some(a=>a.id===image.flowAssetId&&a.kind==='generated_image'&&a.approvalStatus!=='rejected'))throw new Error('Imagem indisponível no lote isolado.');await flowVideoQueueService.approveSceneImage(image.flowSceneId,image.flowAssetId)}
    const latest=read(id);checkRevision(latest,expected)
    const target=latest.scenes.find(x=>x.id===s.id);if(!target)throw new Error('Cena removida.')
    target.chosenImageId=image.id;return save(latest,true)
  }else if(op.kind==='mode'){p.mode=op.mode}
  else if(op.kind==='approve'){
    if(!montageReady(p))throw new Error('Preencha toda a música e aprove as imagens da revisão atual.')
    p.approvedRevision=p.revision
    const manifest=productionManifest(p)
    if(!fs.existsSync(manifest.masterPath)||manifest.scenes.some(s=>!fs.existsSync(s.framePath)))throw new Error('Há arquivos faltando no plano. Restaure a mídia antes de aprovar.')
    const dir=path.join(projectDir(id),'manifests');fs.mkdirSync(dir,{recursive:true})
    const final=path.join(dir,'revision-'+p.revision+'.json'),temp=final+'.'+randomUUID()+'.tmp'
    fs.writeFileSync(temp,JSON.stringify(manifest,null,2));fs.renameSync(temp,final)
    return save(p)
  }
  return save(p,true)
}
export function importPreviewReference(id:string,expected:number,file:string,role:PreviewReference['role']):PreviewProject{
  if(active.has(id))throw new Error('Aguarde a preparação da geração terminar.')
  const p=read(id);checkRevision(p,expected)
  addReference(p,file,path.basename(file),role);return save(p,true)
}
export async function seedMusicCuts(id:string,expected:number,analyze:boolean):Promise<PreviewProject>{
  let p=read(id);checkRevision(p,expected)
  if(p.scenes.length)throw new Error('Para preservar sua direção, a montagem precisa estar vazia.')
  let plan=getFlowMusicSnapshot(p.sourceProjectId,p.trackId).plan
  if(!plan&&analyze)plan=await analyzeFlowMusic({projectId:p.sourceProjectId,trackId:p.trackId,language:'auto',maxCutSec:8})
  p=read(id);checkRevision(p,expected)
  if(!plan)throw new Error('Nenhum mapa musical disponível. Execute a análise da música.')
  if(Math.abs(plan.durationSec-p.duration)>.3)throw new Error('O mapa musical não corresponde à duração do master.')
  const l=stage(p,p.layoutId)
  for(const cut of plan.cuts){
    const start=cut.editStartSec,end=Math.min(p.duration,cut.editEndSec);if(end-start<.05)continue
    const isBand=cut.intervalClass==='instrumental'
    const draft:SceneDraft={track:isBand?'band':'singer',title:'Corte '+cut.sceneNumber,start,end,imagePrompt:'',videoPrompt:'',engine:'comfy',layoutId:l.id,cameraId:l.cameras[0].id,referenceIds:[],motion:[],locked:false}
    validateScene(p,draft);p.scenes.push(makeScene(draft))
  }
  return save(p,true)
}
function guideFile(p:PreviewProject,l:StageLayout,camera:StageLayout['cameras'][number]){
  const key=hash(JSON.stringify({version:1,l,camera})),f=path.join(projectDir(p.id),'guides',key+'.png')
  if(!fs.existsSync(f)){fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,renderStageGuide(l,camera))}
  return f
}
export function previewGuide(id:string,layoutId:string,cameraId:string):string{
  const p=read(id),l=stage(p,layoutId),cam=l.cameras.find(c=>c.id===cameraId)
  if(!cam)throw new Error('Câmera não encontrada.')
  return toAtlasMediaUrl(guideFile(p,l,cam))
}
function ensureFlow(p:PreviewProject){
  if(!p.flowProjectId){
    const dir=path.join(projectDir(p.id),'flow-output');fs.mkdirSync(dir,{recursive:true})
    p.flowProjectId=projectRepository.create({name:'Atlas Preview · '+p.name,projectType:'music',workspace:'flow',projectFolderPath:dir}).id
    save(p)
  }
  if(!p.flowBatchId){
    p.flowBatchId=flowVideoQueueService.createBatch({projectId:p.flowProjectId,title:'Atlas Preview · Frames',mode:'image_only',approvalPolicy:'manual',batchWaitPolicy:'continue_others',concurrency:3,flowProjectMode:'create_new',flowProjectTitle:'Atlas Preview · '+p.name+' · '+p.id.slice(0,8)}).id
    save(p)
  }
  const batch=flowVideoRepository.getBatch(p.flowBatchId)
  if(!batch||batch.projectId!==p.flowProjectId)throw new Error('Lote Flow não pertence ao Preview.')
  return batch
}
export async function generatePreviewImages(id:string,expected:number,sceneIds:string[],confirmedPaidRun:boolean,uploadConsent:boolean):Promise<PreviewProject>{
  if(active.has(id))throw new Error('Já existe um envio em preparação para este Preview.')
  active.add(id)
  try{
    const p=syncPreview(id);checkRevision(p,expected)
    if(!confirmedPaidRun)throw new Error('Confirme a geração no Flow antes de enviar as cenas.')
    if(!uploadConsent)throw new Error('Confirme o direito de uso das referências no Flow.')
    const targets=[...new Set(sceneIds)].map(sid=>p.scenes.find(s=>s.id===sid))
    if(!targets.length||targets.some(s=>!s||s.locked||!s.imagePrompt.trim()||['queued','running','uncertain'].includes(s.generation?.status??'')))throw new Error('Selecione cenas editáveis com prompt e sem geração ativa.')
    const batch=ensureFlow(p),created:string[]=[]
    try {
    for(const s of targets as PreviewScene[]){
      const layout=stage(p,s.layoutId),camera=layout.cameras.find(c=>c.id===s.cameraId)
      if(!camera)throw new Error('Câmera não encontrada.')
      const guide=guideFile(p,layout,camera)
      const registeredGuide=flowImagesRegistry.registerImage({projectId:p.flowProjectId!,localPath:guide,name:'Guia espacial · '+camera.name,type:'cenario',origin:'project_folder',approvalStatus:'approved',reusable:true,uploadRightsConsented:true})
      const ids=[registeredGuide.id]
      const explicitRefs=new Set([...s.referenceIds,...(camera.photoRefId?[camera.photoRefId]:[]),...(layout.backdropRefId?[layout.backdropRefId]:[]),...projectEntities(layout,camera).flatMap(e=>e.entity.referenceIds)])
      for(const rid of explicitRefs){
        const r=p.references.find(r=>r.id===rid);if(!r)throw new Error('Referência ausente no Preview.')
        const ref=flowImagesRegistry.registerImage({projectId:p.flowProjectId!,localPath:r.path,name:r.name,type:r.role==='singer'?'cantor':r.role==='band'?'banda':r.role==='stage'||r.role==='camera'?'cenario':'objeto',origin:'project_folder',approvalStatus:'approved',reusable:true,uploadRightsConsented:true})
        if(!ids.includes(ref.id))ids.push(ref.id)
      }
      const before=new Set(flowVideoRepository.getBatch(batch.id)?.scenes.map(x=>x.id))
      const after=flowVideoQueueService.addScene(batch.id,{mode:'image_only',surface:'images',imagePrompt:s.imagePrompt+'\n'+spatialPrompt(layout,camera),videoPrompt:s.videoPrompt,refOverrides:{selectionMode:'exact',includeIds:ids,excludeIds:[]},settings:{aspectRatio:'16:9',imageVariants:1}})
      const found=after?.scenes.find(x=>!before.has(x.id))
      if(!found)throw new Error('Falha ao reservar a cena no Flow.')
      s.generation={id:randomUUID(),inputRevision:s.inputRevision,flowSceneId:found.id,status:'queued'}
      created.push(found.id);save(p)
    }
    await flowVideoQueueService.startBatch(batch.id,{onlySceneIds:created,confirmedPaidRun,bulk:created.length>1})
    } catch(err){const latest=read(id);for(const s of latest.scenes){if(s.generation&&created.includes(s.generation.flowSceneId)){const remote=flowVideoRepository.getScene(s.generation.flowSceneId);s.generation.status=remote?.status==='draft'&&!remote.jobs.length?'failed':'uncertain';s.generation.error=err instanceof Error?err.message:String(err)}}save(latest);throw err}
    return syncPreview(id)
  }finally{active.delete(id)}
}
