import fs from 'node:fs'
import { hasShow, readShow, writeShow } from './PreviewShowStore'
import path from 'node:path'
import { randomUUID,createHash } from 'node:crypto'
import { getUserDataPath } from '../../paths'
import { projectRepository } from '../../repositories/projectRepository'
import { editorRepository } from '../../repositories/editorRepository'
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
import { DEFAULT_PREVIEW_IMAGE_MODEL, PreviewAutomaticConfigSchema, previewName, StageLayoutSchema,automationBlocksAiEdits,automaticFrameQueue, automationRunning,dependentReferenceJobs,displayImage,normalizeStageLayout,normalizeStageName,toSceneDraft,resolvePreviewVideoEngine,beatStage,type PreviewAutomaticConfig,type PreviewAutomation,type PreviewCaption,type PreviewReferenceJob,type PreviewReferenceRegenerateInput,type PreviewProject,type PreviewCatalog,type PreviewEdit,type PreviewReference,type PreviewScene,type SceneDraft,type StageLayout } from '../../../shared/atlasPreview/contracts'
import { filterHallucinatedPreviewCaptions,isCutActivelySung } from '../../../shared/atlasPreview/captions'
import type { FlowMusicPlan } from '../../../shared/flowMusic'
import { defaultStage,stageForScene,stageWithSecondSinger,locationPrompt,cameraFacesHouse,closeOnPerformer,bandPrompt, spatialPrompt,projectEntities } from '../../../shared/atlasPreview/stageGeometry'
import { ensureSceneTiming,inspectPreviewMontage,planGapClose,planHiddenTrims,planShortGapRepairs,previewMontageGaps,productionManifest } from '../../../shared/atlasPreview/timeline'
import { renderStageGuide } from './stageGuide'
import { directorRulesPrompt } from '../../../shared/atlasPreview/directorRules'
import { previewNeuralMemories } from './previewNeuralMemories'
import { cameraPrompt,sceneAngle,sceneCamera,SHOT_ANGLES } from '../../../shared/atlasPreview/shotAngles'
import { brollLockPrompt,REALISM_PROMPT,stageFarPrompt,brollMayShowPerformance } from '../../../shared/atlasPreview/sceneRealism'
import { fitPresentation,isFree,tellsStory } from '../../../shared/atlasPreview/presentations'
import { FREE_PLACE_PROMPT } from '../../../shared/atlasPreview/storyPlaces'
import { isOpeningScene } from './previewOpening'
import { isObjectReferenceKey,MAX_SCENE_OBJECTS,objectPrompt } from '../../../shared/atlasPreview/storyObjects'
import { automaticScenes,referencePlan,addDetailCameras,type SceneWriterInput,type SceneWriterResult } from './automaticDirection'
import { readPreviewVoices } from './previewVoiceStore'
import { usableVoiceTurns } from '../../../shared/atlasPreview/voices'
import { extraImageLimit } from '../../../shared/atlasPreview/imageReview'
import { REVIEW_BATCH, type PreviewImageReviewer } from './previewImageReview'
import { acceptReference,prepareReferenceRedos,prepareSceneRedos,recordReferenceReview,recordSceneReview,referencesForPerson,referencesToReview,scenesToReview,settleSceneRedos } from './previewAutoReview'
import { readJsonDurable, tryReadJsonDurable, writeJsonDurable, writeJsonFsync } from './durableJson'
import { applyReferenceRevisionNote,backfillDependentParentsBeforeChange,clearSupersededConceptFields,findMatchingHistoricalDependentVersion,isReferenceDependentStale,replaceSupersededReferences,stripConceptClausesForReferenceChange,stripStaleConceptFromScenePrompt,stripWardrobeAndIdentityDescriptions,WARDROBE_LOCK_PROMPT } from '../../../shared/atlasPreview/referenceConsistency'

const root=()=>path.join(getUserDataPath(),'atlas-preview')
const safeId=(id:string)=>{if(!/^[a-zA-Z0-9_-]{1,96}$/.test(id))throw new Error('ID de Preview inválido.');return id}
const projectDir=(id:string)=>path.join(root(),safeId(id))
export const getPreviewProjectDir=(id:string)=>projectDir(id)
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
const automaticWorkers=new Set<string>()
/** Há um executor nesta sessão? Depois de reabrir o app, o plano ainda diz "criando". */
export const automaticWorking=(id:string)=>automaticWorkers.has(id)
const pauseRequested=new Set<string>()
/** A pausa foi pedida, e a etapa em andamento ainda está terminando. */
export const automaticPausing=(id:string)=>pauseRequested.has(id)&&automaticWorkers.has(id)
/** Vezes que uma referência recusada pelo Flow é reenviada sozinha antes de parar e pedir ação da pessoa. */
const REFERENCE_RETRIES=3
/** Espera antes de cada nova tentativa: tempo para o Google Flow liberar a raia e o limite de atividade. */
const REFERENCE_RETRY_DELAYS_MS=[30_000,90_000,180_000]
/** Referências que falharam e já voltaram para a fila; as que esgotaram as tentativas param a produção com o motivo. */
function retryFailedReferences(p:PreviewProject,onlyKeys?:ReadonlySet<string>):{retried:number;exhausted:PreviewReferenceJob[]}{
  let retried=0;const exhausted:PreviewReferenceJob[]=[]
  const scope=onlyKeys?p.automation!.references.filter(j=>onlyKeys.has(j.key)):p.automation!.references
  for(const job of scope.filter(j=>j.status==='failed')){
    const attempts=job.failedAttempts??0
    if(attempts>=REFERENCE_RETRIES){exhausted.push(job);continue}
    recordReferenceHistory(job,job.referenceId)
    job.failedAttempts=attempts+1
    job.referenceId=undefined
    job.flowSceneId=undefined
    job.pendingParents=undefined
    job.status='waiting'
    job.retryAt=Date.now()+REFERENCE_RETRY_DELAYS_MS[Math.min(attempts,REFERENCE_RETRY_DELAYS_MS.length-1)]
    retried++
  }
  return {retried,exhausted}
}
/** Por que cada imagem parou, com o motivo real devolvido pelo Flow. */
function referenceFailureMessage(jobs:readonly PreviewReferenceJob[]):string{
  const detail=jobs.map(job=>`"${job.title}"${(job.error??'').trim()?`: ${(job.error??'').trim().replace(/\.+$/,'')}`:''}`).join('; ')
  return `${jobs.length===1?'A imagem do visual não foi concluída':'As imagens do visual não foram concluídas'} no Flow depois de ${REFERENCE_RETRIES} novas tentativas automáticas: ${detail}. Toque em Continuar para tentar de novo.`
}
const waveformJobs=new Map<string,Promise<EditorWaveform>>()
function hash(s:string|Buffer){return createHash('sha256').update(s).digest('hex')}
function copyTo(id:string,source:string,kind:'images'|'references'|'audio'):string {
  const stat=fs.statSync(source),ext=path.extname(source).toLowerCase()
  if(!stat.isFile()||stat.size<=0||stat.size>(kind==='audio'?1024*1024*1024:64*1024*1024)||!(kind==='audio'?audioExts:imageExts).has(ext))throw new Error('Arquivo não suportado ou inválido.')
  const dest=path.join(projectDir(id),kind,randomUUID()+ext)
  fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest);return dest
}
const clampCoord=(v:number,min:number,max:number)=>Math.min(max,Math.max(min,v))
function read(id:string):PreviewProject {
  const isValid=(v:unknown):v is PreviewProject=>Boolean(v&&typeof v==='object'&&(v as PreviewProject).schemaVersion===1&&(v as PreviewProject).id===id)
  let p:PreviewProject
  try{
    p=readJsonDurable(planFile(id),isValid)
  }catch(err){
    if(err instanceof Error&&err.message.includes('Conteúdo JSON inválido'))throw new Error('Projeto Preview inválido.')
    throw err
  }
  // Legacy plans keep their approved images and timing; normalize video engine and stage names.
  for(const scene of p.scenes)scene.engine=resolvePreviewVideoEngine(scene)
  if(Array.isArray(p.layouts))p.layouts=p.layouts.map(normalizeStageLayout)
  if(p.imageModel===undefined)p.imageModel=DEFAULT_PREVIEW_IMAGE_MODEL
  return p
}
export const readPreviewPlan=(id:string)=>read(id)
/** Ideias já usadas nos outros clipes, dos mais recentes para os mais antigos: a IA não pode repeti-las. */
export function shotsFromOtherPreviews(id:string,limit=90,tracks:readonly PreviewScene['track'][]=['broll','audience']):{track:PreviewScene['track'];title:string;shot:string}[]{
  const seen=new Set<string>()
  return otherPreviews(id).flatMap(p=>p.scenes).filter(s=>tracks.includes(s.track)).flatMap(s=>{
    const key=s.track+s.title.toLowerCase()
    if(seen.has(key))return []
    seen.add(key);return [{track:s.track,title:s.title,shot:s.motion[0]?.action||s.imagePrompt.slice(0,300)}]
  }).slice(0,limit)
}
function otherPreviews(id:string):PreviewProject[]{
  const root=path.dirname(projectDir(id))
  return (fs.existsSync(root)?fs.readdirSync(root):[]).filter(v=>v!==id).flatMap(v=>{try{return [read(v)]}catch{return []}}).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))
}
/** O show desta montagem, se houver. Plano ausente ou inválido conta como clipe comum. */
const showIdOf=(id:string)=>{try{return read(id).showId}catch{return undefined}}
/** A primeira cena de cada outro clipe, de qualquer faixa: nenhuma abertura se repete. */
export function openingsFromOtherPreviews(id:string,limit=40):{track:PreviewScene['track'];title:string;shot:string}[]{
  return otherPreviews(id).flatMap(p=>{
    const s=p.scenes.find(isOpeningScene),shot=s&&(s.motion[0]?.action||s.imagePrompt.slice(0,300))
    return s&&shot?[{track:s.track,title:s.title,shot}]:[]
  }).slice(0,limit)
}
/** Lugar, luz e história já usados nos outros clipes, para a próxima ideia ser outra. */
export function ideasFromOtherPreviews(id:string,limit=12):string[]{
  // Músicas do mesmo show ficam no mesmo lugar de propósito.
  const showId=showIdOf(id)
  return otherPreviews(id).filter(p=>!showId||p.showId!==showId).flatMap(p=>{
    const c=p.automation?.config.concept
    return c?[[c.title,c.story.slice(0,160),c.scenery.slice(0,160),c.lighting.slice(0,100),c.palette.slice(0,80)].filter(Boolean).join(' | ')]:[]
  }).slice(0,limit)
}
/** Mudar a montagem invalida a aprovação e abandonaria um lote já pago no meio do caminho. */
export function assertVideosIdle(id:string){
  const state=tryReadJsonDurable<{status?:string;batch?:unknown}>(path.join(projectDir(id),'video-production','state.json'))
  if(!state)return
  if(state.status==='running'||state.batch)throw new Error('Os vídeos desta montagem estão em produção. Espere o lote terminar ou encerre-o em Produzir vídeos antes de alterar a montagem.')
}
/** Vídeo pronto foi pago com o tempo atual da cena. */
function scenesWithVideo(id:string):Set<string>{
  const state=tryReadJsonDurable<{scenes?:{sceneId:string;video?:unknown}[]}>(path.join(projectDir(id),'video-production','state.json'))
  return new Set((state?.scenes??[]).filter(s=>s.video).map(s=>s.sceneId))
}
function save(p:PreviewProject,bump=false):PreviewProject {
  if(bump)assertVideosIdle(p.id)
  for(const scene of p.scenes)scene.engine=resolvePreviewVideoEngine(scene)
  if(bump){p.revision++;p.approvedRevision=null}
  p.updatedAt=now()
  writeJsonDurable(planFile(p.id),p)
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
function makeScene(d:SceneDraft):PreviewScene{return {...d,engine:resolvePreviewVideoEngine(d),id:randomUUID(),inputRevision:1,images:[],chosenImageId:null,generation:null}}
function readDiskFlowMusicCaptions(sourceProjectId:string,trackId:string,duration:number):PreviewCaption[]{
  try{
    const key=hash(JSON.stringify([sourceProjectId,trackId]))
    const rootDir=path.join(getUserDataPath(),'flow-music',key)
    for(const file of [path.join(rootDir,'plan.json'),path.join(rootDir,'02_Legendas','subtitles-aligned.json'),path.join(rootDir,'02_Legendas','whisper-raw.json')]){
      if(!fs.existsSync(file))continue
      const parsed=JSON.parse(fs.readFileSync(file,'utf8')) as {captions?:PreviewCaption[];cues?:PreviewCaption[]}
      const raw=Array.isArray(parsed.captions)&&parsed.captions.length?parsed.captions:Array.isArray(parsed.cues)?parsed.cues:[]
      const cleaned=filterHallucinatedPreviewCaptions(raw,duration)
      if(cleaned.length)return cleaned
    }
  }catch{/* fallback para música sem análise prévia */}
  return []
}
function resolvePreviewCaptions(sourceProjectId:string,trackId:string,duration:number,plan?:FlowMusicPlan|null):PreviewCaption[]{
  if(plan?.captions?.length){
    const fromPlan=filterHallucinatedPreviewCaptions(plan.captions,duration)
    if(fromPlan.length)return fromPlan
  }
  const trackCaps=musicRepository.get(trackId)?.captions
  if(Array.isArray(trackCaps)&&trackCaps.length){
    const fromTrack=filterHallucinatedPreviewCaptions(trackCaps,duration)
    if(fromTrack.length)return fromTrack
  }
  return readDiskFlowMusicCaptions(sourceProjectId,trackId,duration)
}
function previewCoverUrl(p:PreviewProject):string|null{
  const order:PreviewScene['track'][]=['singer','band','audience','broll']
  for(const track of order){
    for(const s of p.scenes){
      if(s.track!==track)continue
      const img=displayImage(s)
      if(img?.url&&(!img.path||fs.existsSync(img.path)))return img.url
    }
  }
  const ref=p.references.find(r=>r.role==='stage'&&(!r.path||fs.existsSync(r.path)))
    ??p.references.find(r=>r.role==='singer'&&(!r.path||fs.existsSync(r.path)))
    ??p.references.find(r=>!r.path||fs.existsSync(r.path))
  return ref?.url??null
}
export function catalogPreview():PreviewCatalog {
  const musicProjects=projectRepository.list({workspace:'music'})
  const projectById=new Map(musicProjects.map(p=>[p.id,p]))
  const previews:PreviewCatalog['previews']=[]
  if(fs.existsSync(root()))for(const e of fs.readdirSync(root(),{withFileTypes:true}))if(e.isDirectory()){
    try{
      const p=read(e.name)
      const linked=projectById.get(p.sourceProjectId)
      const sourceChannelId=linked?.channelId!==undefined?linked.channelId:(p.sourceChannelId??null)
      const channelName=linked?.channelName??p.channelName??null
      previews.push({
        id:p.id,
        name:p.name,
        channelName,
        sourceProjectId:p.sourceProjectId,
        sourceChannelId,
        mode:p.mode,
        sceneCount:p.scenes.length,
        readySceneCount:p.scenes.filter(s=>Boolean(displayImage(s))).length,
        coverUrl:previewCoverUrl(p),
        automationRunning:automationRunning(p.automation),
        ...(p.showId?{showId:p.showId}:{}),
        duration:p.duration,
        updatedAt:p.updatedAt,
        approvedRevision:p.approvedRevision,
      })
    }catch{/* isolated incomplete project */}
  }
  return {previews:previews.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),sources:musicProjects.map(p=>{
    const tracks=musicRepository.list({projectId:p.id}).map(t=>({id:t.id,name:t.name,duration:t.duration}))
    return {id:p.id,name:p.name,...(p.channelId!==undefined?{channelId:p.channelId}:{}),channelName:p.channelName??null,tracks}
  })}
}
export async function createPreview(input:{projectId:string;trackId:string;mode:PreviewProject['mode'];importLive:boolean;secondaryChannelId?:string|null;/** Música de um show: a montagem nasce com o ID reservado por ele. */show?:{id:string;previewId:string}}):Promise<PreviewProject>{
  const source=projectRepository.get(input.projectId),track=musicRepository.get(input.trackId)
  if(!source||source.workspace==='flow'||!track||track.projectId!==source.id)throw new Error('Escolha música e projeto válidos.')
  if(input.secondaryChannelId&&input.secondaryChannelId===source.channelId)throw new Error('Escolha um segundo cantor diferente do primeiro.')
  if(input.secondaryChannelId&&!readArtistCastForChannel(input.secondaryChannelId))throw new Error('Cadastre o segundo cantor em Canais antes de criar a dupla.')
  const duration=await probeAudioDuration(track.originalPath)
  if(!duration||duration<=0)throw new Error('Não foi possível medir a música original.')
  const id=input.show?.previewId??randomUUID()
  const cast=readArtistCastForChannel(source.channelId)
  let live:LiveDirectorProjectPlan|null=null
  if(input.importLive){
    const f=path.join(getUserDataPath(),'live-director',safeId(source.id)+'.json')
    if(!fs.existsSync(f))throw new Error('Não existe um plano salvo no Live Director para essa música.')
    live=JSON.parse(fs.readFileSync(f,'utf8')) as LiveDirectorProjectPlan
    if(live.schemaVersion!==1||live.projectId!==source.id||live.trackId!==track.id||!live.direction)throw new Error('A direção do Live Director não pertence a esta faixa.')
  }
  const masterPath=copyTo(id,track.originalPath,'audio')
  const secondaryChannelId=input.secondaryChannelId??live?.secondaryChannelId??null
  const second=secondaryChannelId?readArtistCastForChannel(secondaryChannelId):null
  const layout=defaultStage(randomUUID,[cast?.stageName??source.channelName??'Cantor',...(second?[second.stageName]:[])],cast?.bandMembers??[])
  const initialCaptions=resolvePreviewCaptions(source.id,track.id,duration)
  const p:PreviewProject={schemaVersion:1,id,sourceProjectId:source.id,trackId:track.id,name:previewName(source.name,track.name),channelName:source.channelName??null,sourceChannelId:source.channelId,...(second?{secondaryChannelId}:{}),...(input.show?{showId:input.show.id}:{}),masterPath,masterUrl:toAtlasMediaUrl(masterPath),duration,mode:input.mode,imageModel:DEFAULT_PREVIEW_IMAGE_MODEL,revision:1,layoutId:layout.id,layouts:[layout],references:[],scenes:[],...(initialCaptions.length?{captions:initialCaptions}:{}),approvedRevision:null,flowProjectId:null,flowBatchId:null,createdAt:now(),updatedAt:now()}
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
      importScene({track,title:scene.title,start:scene.startSec,end:scene.endSec,imagePrompt:scene.imagePrompt,videoPrompt:scene.videoPrompt,engine:scene.engine==='atlas_flow'?'flow':'comfy',layoutId:layout.id,cameraId:layout.cameras[scene.kind.includes('audience')?3:0].id,referenceIds:scene.referenceIds.flatMap(id=>refs.get(id)??[]),motion:[],locked:false,...(track==='audience'?{singing:scene.kind==='audience_singing'}:{})},scene.frameImagePath,scene.approved)
    }
  }
  return save(p)
}
/** Montagens feitas a partir de um projeto de música. Sem `sourceProjectId`, todas. */
export function listPreviewSources(sourceProjectId?:string):Pick<PreviewProject,'id'|'name'|'sourceProjectId'|'trackId'|'flowProjectId'>[]{
  if(!fs.existsSync(root()))return []
  return fs.readdirSync(root(),{withFileTypes:true}).filter(e=>e.isDirectory()).flatMap(e=>{
    try{
      const p=read(e.name)
      return !sourceProjectId||p.sourceProjectId===sourceProjectId?[{id:p.id,name:p.name,sourceProjectId:p.sourceProjectId,trackId:p.trackId,flowProjectId:p.flowProjectId}]:[]
    }catch{return []/* isolated incomplete project */}
  })
}
export function editorsUsingPreview(id:string){
  const base=path.resolve(projectDir(id)).toLowerCase()+path.sep
  return editorRepository.listProjects().filter(e=>editorRepository.listAssets(e.id).some(a=>path.resolve(a.sourcePath).toLowerCase().startsWith(base)))
}
/** Só confere, sem apagar nada. `removedEditors` são as edições que saem na mesma exclusão. */
export function assertPreviewRemovable(id:string,removedEditors:ReadonlySet<string>=new Set(),wholeShow=false):PreviewProject{
  const p=syncPreview(id)
  // Criação interrompida deixa músicas sem show: essas saem sozinhas.
  if(p.showId&&!wholeShow&&hasShow(p.showId))throw new Error('Esta música faz parte de um show. Exclua o show inteiro.')
  // O plano pode dizer "gerando" depois de o app reabrir; só há trabalho de verdade com um executor nesta sessão ou cena no Flow.
  if(active.has(id)||automaticWorkers.has(id))throw new Error(`A produção automática de "${p.name}" no Atlas Preview está em andamento. Pause e espere a etapa atual terminar antes de excluir.`)
  const batches=p.flowProjectId&&p.flowProjectId!==p.sourceProjectId?flowVideoRepository.listBatches(p.flowProjectId):[]
  if(batches.some(b=>b.scenes.some(s=>['queued','generating_image','generating_video'].includes(s.status))))throw new Error('Há imagens ou vídeos desta montagem sendo gerados no Flow. Espere terminar antes de excluir.')
  assertVideosIdle(id)
  // O Editor lê os vídeos direto desta pasta: excluir deixaria a edição sem mídia.
  const editor=editorsUsingPreview(id).find(e=>!removedEditors.has(e.id))
  if(editor)throw new Error(`O projeto "${editor.name}" do Editor usa os vídeos desta montagem. Exclua esse projeto no Editor primeiro.`)
  return p
}
/**
 * Exclui só a montagem: a pasta dela vai para a Lixeira e o projeto Flow interno some do banco.
 * O projeto musical, a faixa original e a análise da letra não são tocados.
 */
export async function deletePreview(id:string,trash:(dir:string)=>Promise<void>,removedEditors?:ReadonlySet<string>,wholeShow=false):Promise<void>{
  const p=assertPreviewRemovable(id,removedEditors,wholeShow)
  const flowId=p.flowProjectId&&p.flowProjectId!==p.sourceProjectId?p.flowProjectId:null
  await trash(projectDir(id))
  if(fs.existsSync(planFile(id)))throw new Error('A montagem não pôde ir para a Lixeira. Nada foi excluído.')
  if(flowId&&projectRepository.get(flowId)?.workspace==='flow')projectRepository.remove(flowId)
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
export function resolveRemoteImageStatus(
  remote: ReturnType<typeof flowVideoRepository.getScene>,
  hasSavedImage: boolean,
  activeDispatch: boolean,
  exactReferences: boolean,
  currentStatus: PreviewScene['generation'] extends infer G ? (G extends { status: infer S } ? S : never) : never,
): 'queued'|'running'|'ready'|'failed'|'cancelled'|'uncertain' {
  if(!remote)return 'uncertain'
  const jobs=remote.jobs.filter(j=>j.step==='image'),last=jobs.at(-1)
  const hasUncertainJob=jobs.some(j=>j.reconciliationRequired||j.status==='reconciliation_required')
  const pausedWithUnresolvedJob=remote.status==='paused'&&jobs.length>0&&!['failed','cancelled','completed'].includes(last?.status??'')
  if(hasUncertainJob||pausedWithUnresolvedJob)return 'uncertain'
  if(remote.status==='generating_image'||jobs.some(j=>j.status==='running'))return 'running'
  if(remote.status==='queued'||jobs.some(j=>j.status==='queued'))return 'queued'
  if(hasSavedImage)return 'ready'
  if(remote.status==='cancelled'||last?.status==='cancelled')return 'cancelled'
  if(remote.status==='failed'||remote.status==='paused'||last?.status==='failed'||(exactReferences&&remote.status==='draft'&&!remote.jobs.length&&!activeDispatch))return 'failed'
  return currentStatus
}
export function syncPreview(id:string):PreviewProject{
  const p=read(id);let changed=false
  if(!p.captions?.length){
    const loadedCaptions=resolvePreviewCaptions(p.sourceProjectId,p.trackId,p.duration)
    if(loadedCaptions.length){p.captions=loadedCaptions;changed=true}
  }
  for(const s of p.scenes){
    const g=s.generation;if(!g||!p.flowProjectId)continue
    const remote=flowVideoRepository.getScene(g.flowSceneId)
    // O projeto auxiliar do Flow foi apagado: sem isto a cena ficaria "gerando" para sempre.
    if(!remote&&['queued','running'].includes(g.status)&&!active.has(id)){g.status='uncertain';g.error='O envio não existe mais no Flow do Atlas. Confira no Flow e libere a cena para gerar de novo.';changed=true}
    if(!remote||remote.projectId!==p.flowProjectId||remote.mode!=='image_only'||remote.batchId!==p.flowBatchId)continue
    for(const a of remote.assets.filter(a=>a.kind==='generated_image'&&a.approvalStatus!=='rejected')){
      if(s.images.some(i=>i.flowAssetId===a.id)||!fs.existsSync(a.filePath))continue
      try{const f=copyTo(p.id,a.filePath,'images');s.images.push({id:randomUUID(),path:f,url:toAtlasMediaUrl(f),inputRevision:g.inputRevision,flowSceneId:remote.id,flowAssetId:a.id,createdAt:now()});changed=true}catch{/* incomplete download, retry on next read */}
    }
    const status=resolveRemoteImageStatus(remote,s.images.some(i=>i.flowSceneId===remote.id),active.has(id),Boolean(s.exactReferences),g.status)
    if(status!==g.status||((remote.errorMessage!=null||!['failed','uncertain'].includes(status))&&(g.error??null)!==(remote.errorMessage??null))){g.status=status;g.error=remote.errorMessage??(['failed','uncertain'].includes(status)?g.error:undefined);changed=true}
  }
  if(changed)save(p)
  if(p.automation&&!active.has(id))syncReferenceJobs(p)
  if(automationRunning(p.automation)&&!automaticWorkers.has(id))p.automation!.interrupted=true
  return p
}
async function approveRemoteFrame(p:PreviewProject,image:PreviewScene['images'][number]){
  if(!image.flowSceneId||!image.flowAssetId)return
  const remote=flowVideoRepository.getScene(image.flowSceneId)
  // Projeto auxiliar apagado: o frame já está guardado no Preview e continua válido.
  if(!remote&&fs.existsSync(image.path))return
  if(remote?.projectId!==p.flowProjectId||remote.mode!=='image_only'||remote.batchId!==p.flowBatchId||!remote.assets.some(a=>a.id===image.flowAssetId&&a.kind==='generated_image'&&a.approvalStatus!=='rejected'))throw new Error('Imagem indisponível no lote isolado.')
  await flowVideoQueueService.approveSceneImage(image.flowSceneId,image.flowAssetId)
}
export async function patchPreview(id:string,expected:number,op:PreviewEdit):Promise<PreviewProject>{
  if(active.has(id))throw new Error('Aguarde a preparação da geração terminar.')
  const p=syncPreview(id)
  if(op.kind==='aiProvider'){
    const nextProvider=op.provider??null
    if((p.aiProvider??null)===nextProvider)return p
    p.aiProvider=nextProvider
    return save(p,false)
  }
  checkRevision(p,expected)
  if(op.kind==='imageModel'){
    const nextModel=op.imageModel??null
    if((p.imageModel??null)===nextModel)return p
    p.imageModel=nextModel
    if(p.flowBatchId&&typeof flowVideoQueueService.updateBatch==='function'){
      const batch=flowVideoRepository.getBatch(p.flowBatchId)
      if(batch&&batch.projectId===p.flowProjectId){
        flowVideoQueueService.updateBatch(batch.id,{defaultSettings:{...batch.defaultSettings,imageModel:nextModel}})
      }
    }
    return save(p,false)
  }
  if(op.kind==='videoModel'){
    if((p.videoModel??null)===op.videoModel)return p
    p.videoModel=op.videoModel
    return save(p,false)
  }
  if(op.kind==='aiCameras'){
    if((p.aiCameras??false)===op.allowed)return p
    p.aiCameras=op.allowed
    return save(p,false)
  }
  if(p.automation&&p.automation.status!=='review')throw new Error('Conclua ou encerre a produção automática para editar a montagem.')
  if(op.kind==='mode'){if(p.mode===op.mode)return p;p.mode=op.mode;return save(p)}
  assertVideosIdle(id)
  if(op.kind==='secondSinger'){
    if(p.automation)throw new Error('A formação já foi definida nesta produção.')
    const old=stage(p,p.layoutId)
    const cast=op.channelId?readArtistCastForChannel(op.channelId):null
    if(op.channelId&&(!cast||cast.channelId===p.sourceChannelId))throw new Error('Selecione o segundo cantor registrado, diferente do primeiro.')
    const changed=stageWithSecondSinger(old,cast?.stageName??null,randomUUID)
    const next=structuredClone(changed),singer=next.entities.filter(e=>e.kind==='singer')[1]
    const file=cast?.characterSheetPath??cast?.primaryPhotoPath
    if(cast&&singer&&!singer.locked&&!singer.referenceIds.length&&file&&fs.existsSync(file)){
      const name='Identidade · '+cast.stageName
      singer.referenceIds=[(p.references.find(r=>r.role==='singer'&&r.name===name&&fs.existsSync(r.path))??addReference(p,file,name,'singer')).id]
    }
    if(same(next,old))return p
    next.id=randomUUID();StageLayoutSchema.parse(next);validateLayout(p,next)
    p.layouts.push(next);p.layoutId=next.id
    for(const s of p.scenes)if(!s.locked&&!s.images.length&&!s.generation)s.layoutId=next.id
    return save(p,true)
  }
  if(op.kind==='restoreStage'){
    // Desfaz o que a IA mudou no palco: cenas que acompanharam o mapa novo voltam para o anterior.
    const now=stage(p,p.layoutId),before=stage(p,op.layoutId)
    if(now.id===before.id)return p
    for(const e of [...now.entities,...now.cameras].filter(e=>e.locked)){
      const old=[...before.entities,...before.cameras].find(x=>x.id===e.id)
      if(!old||!same({...old,locked:true},e))throw new Error('Destrave o item antes de desfazer a mudança.')
    }
    p.layoutId=before.id
    for(const s of p.scenes)if(!s.locked&&s.layoutId===now.id&&before.cameras.some(c=>c.id===s.cameraId))s.layoutId=before.id
    return save(p,true)
  }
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
    validateScene(p,op.scene)
    const created=makeScene(op.scene)
    if(op.scene.referenceIds.length)created.exactReferences=true
    p.scenes.push(created)
  }else if(op.kind==='updateScene'){
    const s=p.scenes.find(s=>s.id===op.sceneId);if(!s)throw new Error('Cena não encontrada.')
    const draft=toSceneDraft(s)
    const next={...op.scene,engine:resolvePreviewVideoEngine(op.scene)}
    if(s.locked&&!same({...draft,locked:false},next))throw new Error('Destrave a cena antes de editar.')
    const refsChanged=!same(draft.referenceIds,next.referenceIds)
    if(same(draft.motion,next.motion)&&next.motion.length){
      const promptOrTrackChanged=draft.imagePrompt!==next.imagePrompt||draft.track!==next.track
      if(promptOrTrackChanged){
        const preserveProps=next.track==='broll'&&!next.referenceIds.some(rid=>{const role=p.references.find(r=>r.id===rid)?.role;return role==='singer'||role==='band'})
        next.motion=next.motion.map(m=>next.motion.length===1||draft.track!==next.track?{...m,action:''}:{...m,action:stripWardrobeAndIdentityDescriptions(m.action,{preserveProps}).slice(0,1000)})
      }else if(refsChanged){
        const preserveProps=next.track==='broll'&&!next.referenceIds.some(rid=>{const role=p.references.find(r=>r.id===rid)?.role;return role==='singer'||role==='band'})
        next.motion=next.motion.map(m=>({...m,action:stripWardrobeAndIdentityDescriptions(m.action,{preserveProps}).slice(0,1000)}))
      }
    }
    validateScene(p,next,s.id)
    const visual=(d:SceneDraft)=>({track:d.track,stageLights:beatStage(d),imagePrompt:d.imagePrompt,layoutId:d.layoutId,cameraId:d.cameraId,angle:d.angle,referenceIds:d.referenceIds})
    const changed=!same(visual(draft),visual(next))
    Object.assign(s,next)
    if(refsChanged)s.exactReferences=next.referenceIds.length>0
    if(changed)s.inputRevision++
  }else if(op.kind==='deleteScene'){
    const s=p.scenes.find(s=>s.id===op.sceneId)
    if(!s||s.locked||s.generation?.status==='running'||s.generation?.status==='queued'||s.generation?.status==='uncertain')throw new Error('Destrave a cena e aguarde a geração terminar.')
    p.scenes=p.scenes.filter(s=>s.id!==op.sceneId)
  }else if(op.kind==='selectImage'){
    const s=p.scenes.find(s=>s.id===op.sceneId),image=s?.images.find(i=>i.id===op.imageId)
    if(!s||!image||s.locked)throw new Error('Escolha uma imagem desta cena e destrave a cena.')
    await approveRemoteFrame(p,image)
    const latest=read(id);checkRevision(latest,expected)
    const target=latest.scenes.find(x=>x.id===s.id);if(!target)throw new Error('Cena removida.')
    // Escolher uma versão antiga é decisão da pessoa: a imagem passa a valer para o texto atual, sem gerar de novo.
    const picked=target.images.find(i=>i.id===image.id);if(!picked)throw new Error('Imagem removida.')
    picked.inputRevision=target.inputRevision
    target.chosenImageId=image.id;return save(latest,true)
  }else if(op.kind==='approveDisplayed'){
    if(p.scenes.some(s=>!displayImage(s)||displayImage(s)?.inputRevision!==s.inputRevision||['queued','running','uncertain'].includes(s.generation?.status??'')))throw new Error('Aguarde todos os frames da revisão atual.')
    if(p.scenes.every(s=>s.chosenImageId===displayImage(s)?.id))return p
    // An explicit user decision approves the displayed stills, never video.
    active.add(id)
    try{
      for(const s of p.scenes){
        const image=displayImage(s)!
        if(s.chosenImageId===image.id)continue
        await approveRemoteFrame(p,image)
        s.chosenImageId=image.id
      }
      return save(p,true)
    }finally{active.delete(id)}
  }
  else if(op.kind==='repairShortGaps'){
    const repairs=planShortGapRepairs(p)
    if(!repairs.length)throw new Error('Não há lacunas de até 0,25 s que possam ser ajustadas com um frame aprovado e uma cena destravada.')
    for(const repair of repairs){
      const s=p.scenes.find(x=>x.id===repair.sceneId)!
      validateScene(p,repair.draft,s.id)
      Object.assign(s,repair.draft)
    }
    return save(p,true)
  }
  else if(op.kind==='closeGap'){
    const gap=previewMontageGaps(p).find(g=>Math.abs(g.start-op.start)<.001&&Math.abs(g.end-op.end)<.001)
    if(!gap)throw new Error('Esse trecho vazio não existe mais.')
    const repairs=planGapClose(p,gap)
    if(!repairs)throw new Error('As cenas ao lado não alcançam esse trecho. Crie uma cena nele ou destrave as vizinhas.')
    for(const repair of repairs){
      const s=p.scenes.find(x=>x.id===repair.sceneId)!
      validateScene(p,repair.draft,s.id)
      Object.assign(s,repair.draft)
    }
    return save(p,true)
  }
  else if(op.kind==='trimHidden'){
    const trims=planHiddenTrims(p,scenesWithVideo(id))
    if(!trims.length)throw new Error('Não há LipSync escondido para tirar.')
    for(const trim of trims){
      const s=p.scenes.find(x=>x.id===trim.sceneId)!
      validateScene(p,trim.draft,s.id)
      Object.assign(s,trim.draft)
    }
    return save(p,true)
  }
  else if(op.kind==='approve'){
    const check=inspectPreviewMontage(p)
    if(!check.ready){
      const reasons=[!p.scenes.length?'nenhuma cena criada':null,check.gaps.length?`${check.gaps.length} lacuna(s); primeira: ${check.gaps[0].start.toFixed(3)}–${check.gaps[0].end.toFixed(3)} s`:null,check.unapproved.length?`${check.unapproved.length} frame(s) sem aprovação`:null,check.missing.length?`${check.missing.length} frame(s) ausentes ou desatualizados`:null,check.processing.length?`${check.processing.length} geração(ões) pendente(s)`:null].filter(Boolean)
      throw new Error('Montagem ainda não está pronta: '+reasons.join('; ')+'. Confira as pendências da montagem.')
    }
    p.approvedRevision=p.revision
    const manifest=productionManifest(p)
    if(!fs.existsSync(manifest.masterPath)||manifest.scenes.some(s=>!fs.existsSync(s.framePath)))throw new Error('Há arquivos faltando no plano. Restaure a mídia antes de aprovar.')
    const dir=path.join(projectDir(id),'manifests')
    writeJsonFsync(path.join(dir,'revision-'+p.revision+'.json'),manifest)
    return save(p)
  }
  return save(p,true)
}
/** O envio automático ocupa o Preview por instantes; espera ele acabar em vez de perder o pedido do usuário. */
export async function waitForAutomaticSend(id:string,timeoutMs=60_000):Promise<void>{
  const limit=Date.now()+timeoutMs
  while(active.has(id)&&automaticWorkers.has(id)&&Date.now()<limit)await new Promise(resolve=>setTimeout(resolve,250))
}
/** A resposta da IA espera qualquer envio em preparação, inclusive o de outra cena que a pessoa acabou de mandar gerar. */
export async function waitForPreviewIdle(id:string,timeoutMs=60_000):Promise<void>{
  const limit=Date.now()+timeoutMs
  while(active.has(id)&&Date.now()<limit)await new Promise(resolve=>setTimeout(resolve,100))
}
export function applyPreviewBatchMutation<T>(
  id:string,
  expected:number,
  mutator:(p:PreviewProject,helpers:{validateScene:(d:SceneDraft,excludeId?:string)=>void;validateLayout:(l:StageLayout)=>void;makeScene:(d:SceneDraft)=>PreviewScene;stage:(layoutId:string)=>StageLayout})=>{changed:boolean;/** false: nome, modo ou texto de direção, que não derrubam a aprovação. */montageChanged?:boolean;result:T},
):{project:PreviewProject;result:T}{
  if(active.has(id))throw new Error('Aguarde a preparação da geração terminar.')
  const current=syncPreview(id);checkRevision(current,expected)
  if(automationBlocksAiEdits(current.automation))throw new Error('O Atlas ainda está preparando o visual do clipe. Peça de novo quando as cenas começarem a aparecer.')
  const working=structuredClone(current)
  const out=mutator(working,{
    validateScene:(d,excludeId)=>validateScene(working,d,excludeId),
    validateLayout:(l)=>validateLayout(working,l),
    makeScene,
    stage:(layoutId)=>stage(working,layoutId),
  })
  const project=out.changed?save(working,out.montageChanged??true):current
  return {project,result:out.result}
}
export function importPreviewReference(id:string,expected:number,file:string,role:PreviewReference['role']):PreviewProject{
  if(active.has(id))throw new Error('Aguarde a preparação da geração terminar.')
  const p=read(id);checkRevision(p,expected)
  if(p.automation&&p.automation.status!=='review')throw new Error('Conclua ou encerre a produção automática para editar referências.')
  addReference(p,file,path.basename(file),role);return save(p,true)
}
export async function seedMusicCuts(id:string,expected:number,analyze:boolean):Promise<PreviewProject>{
  let p=read(id);checkRevision(p,expected)
  if(automationRunning(p.automation))throw new Error('A produção automática está em andamento.')
  if(p.scenes.length)throw new Error('Para preservar sua direção, a montagem precisa estar vazia.')
  let plan=getFlowMusicSnapshot(p.sourceProjectId,p.trackId).plan
  if(!plan&&analyze)plan=await analyzeFlowMusic({projectId:p.sourceProjectId,trackId:p.trackId,language:'auto',maxCutSec:8})
  p=read(id);checkRevision(p,expected)
  if(!plan)throw new Error('Nenhum mapa musical disponível. Execute a análise da música.')
  if(Math.abs(plan.durationSec-p.duration)>.3)throw new Error('O mapa musical não corresponde à duração do master.')
  const captions=resolvePreviewCaptions(p.sourceProjectId,p.trackId,p.duration,plan)
  if(captions.length)p.captions=captions
  const l=stage(p,p.layoutId)
  for(let i=0;i<plan.cuts.length;i++){
    const cut=plan.cuts[i]
    const start=cut.editStartSec,end=Math.min(p.duration,cut.editEndSec);if(end-start<.05)continue
    const sung=isCutActivelySung(cut,plan.cuts,i,captions)
    const chosen=cut.editorChoice==='plateia'?'audience':cut.editorChoice==='instrumental'?'broll':cut.editorChoice==='banda_instrumental'?'band':null
    const draft:SceneDraft={track:sung?'singer':chosen??(i===0?'broll':'band'),title:'Corte '+cut.sceneNumber,start,end,imagePrompt:'',videoPrompt:'',engine:'comfy',layoutId:l.id,cameraId:l.cameras[0].id,referenceIds:[],motion:[],locked:false}
    validateScene(p,draft);p.scenes.push(makeScene(draft))
  }
  return save(p,true)
}
function guideFile(p:PreviewProject,l:StageLayout,camera:StageLayout['cameras'][number]){
  const key=hash(JSON.stringify({version:2,l,camera})),f=path.join(projectDir(p.id),'guides',key+'.png')
  if(!fs.existsSync(f)){fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,renderStageGuide(l,camera))}
  return f
}
export function previewGuide(id:string,layoutId:string,cameraId:string):string{
  const p=read(id),l=stage(p,layoutId),cam=l.cameras.find(c=>c.id===cameraId)
  if(!cam)throw new Error('Câmera não encontrada.')
  return toAtlasMediaUrl(guideFile(p,l,cam))
}
function ensureFlow(p:PreviewProject){
  if(p.flowProjectId&&!projectRepository.get(p.flowProjectId)){p.flowProjectId=null;p.flowBatchId=null}
  if(p.flowBatchId&&!flowVideoRepository.getBatch(p.flowBatchId))p.flowBatchId=null
  if(!p.flowProjectId){
    const dir=path.join(projectDir(p.id),'flow-output');fs.mkdirSync(dir,{recursive:true})
    p.flowProjectId=projectRepository.create({name:'Atlas Preview · '+p.name,projectType:'music',workspace:'flow',projectFolderPath:dir}).id
    save(p)
  }
  if(!p.flowBatchId){
    const created=flowVideoQueueService.createBatch({projectId:p.flowProjectId,title:'Atlas Preview · Frames',mode:'image_only',approvalPolicy:'manual',batchWaitPolicy:'continue_others',concurrency:3,flowProjectMode:'create_new',flowProjectTitle:'Atlas Preview · '+p.name+' · '+p.id.slice(0,8)})
    p.flowBatchId=created.id
    if(p.imageModel&&typeof flowVideoQueueService.updateBatch==='function'&&created.defaultSettings){
      flowVideoQueueService.updateBatch(created.id,{defaultSettings:{...created.defaultSettings,imageModel:p.imageModel}})
    }
    save(p)
  }
  const batch=flowVideoRepository.getBatch(p.flowBatchId)
  if(!batch||batch.projectId!==p.flowProjectId)throw new Error('Lote Flow não pertence ao Preview.')
  return batch
}
export function ensurePreviewVideoFlow(id:string,revision:number){const p=read(id);checkRevision(p,revision);return ensureFlow(p)}
/** Regras que a pessoa salvou. Leia antes de abrir o plano: entre abrir e gravar não pode haver espera. */
async function savedRules(id:string):Promise<string[]>{
  return (await previewNeuralMemories(read(id))).fixedRules
}
export async function generatePreviewImages(id:string,expected:number,sceneIds:string[],confirmedPaidRun:boolean,uploadConsent:boolean,automatic=false):Promise<PreviewProject>{
  if(!automatic)await waitForAutomaticSend(id)
  if(active.has(id))throw new Error('Já existe um envio em preparação para este Preview.')
  active.add(id)
  try{
    const fixedRules=await savedRules(id)
    const p=syncPreview(id);checkRevision(p,expected)
    if(!automatic&&automationBlocksAiEdits(p.automation))throw new Error('Espere o visual do clipe ficar pronto antes de gerar cenas.')
    if(!confirmedPaidRun)throw new Error('Confirme a geração no Flow antes de enviar as cenas.')
    if(!uploadConsent)throw new Error('Confirme o direito de uso das referências no Flow.')
    const targets=[...new Set(sceneIds)].map(sid=>p.scenes.find(s=>s.id===sid))
    if(!targets.length||targets.some(s=>!s||s.locked||!s.imagePrompt.trim()||['queued','running','uncertain'].includes(s.generation?.status??'')))throw new Error('Selecione cenas editáveis com prompt e sem geração ativa.')
    const batch=ensureFlow(p),created:string[]=[]
    try {
    for(const s of targets as PreviewScene[]){
      const layout=stage(p,s.layoutId),camera=sceneCamera(layout,s),angle=sceneAngle(layout,s)
      if(!camera)throw new Error('Câmera não encontrada.')
      const broll=s.track==='broll',far=beatStage(s)
      // No clipe com história, cantor e B-roll saem do palco: sem banda ao fundo, sem guia do mapa e sem lugar único.
      // No formato livre a banda também sai do mapa do palco: toca no lugar que a cena pede.
      const free=isFree(p.automation?.config.presentation)&&s.track!=='audience'
      const story=free||tellsStory(p.automation?.config.presentation)&&(broll||s.track==='singer')
      // B-roll nunca puxa sozinho o cantor, a banda ou a foto da câmera (que mostra os dois): só o que foi escolhido, ou o cenário.
      const validIds=new Set(p.references.map(r=>r.id))
      const rawRefs=s.exactReferences||broll&&s.referenceIds.length?s.referenceIds:broll?[...(layout.backdropRefId?[layout.backdropRefId]:[])]:[...s.referenceIds,...(camera.photoRefId?[camera.photoRefId]:[]),...(layout.backdropRefId?[layout.backdropRefId]:[]),...projectEntities(layout,camera).flatMap(e=>e.entity.referenceIds)]
      // Nunca envia versão antiga (historyReferenceIds) nem a ficha oficial (sourceIds) depois que o figurino/referência ativa já existe.
      const explicitRefs=new Set(replaceSupersededReferences(p.automation,rawRefs,validIds))
      // A foto do palco vazio só mostra um lado do lugar; na banda vista por trás, a vista da plateia mostra o outro. Com a câmera virada para o palco, ela punha o público atrás dos músicos.
      const freshJobRef=(key:string)=>{
        const j=p.automation?.references.find(r=>r.key===key)
        return j?.referenceId&&!isReferenceDependentStale(p.automation!.references,j)?j.referenceId:undefined
      }
      // Se uma referência dependente (ex.: Palco completo) ficou desatualizada após trocar cantor/banda/palco, ela nunca entra na nova geração.
      let removedStaleCamera=false
      for(const job of p.automation?.references??[]){
        if(job.referenceId&&explicitRefs.has(job.referenceId)&&isReferenceDependentStale(p.automation!.references,job)){
          explicitRefs.delete(job.referenceId)
          if(job.role==='camera')removedStaleCamera=true
        }
      }
      const setRef=freshJobRef('stage'),houseRef=freshJobRef('audience')
      if(removedStaleCamera&&setRef)explicitRefs.add(setRef)
      // De longe, a foto do palco completo diz quem está em cima dele (somente se estiver em dia com as referências atuais).
      const fullStage=freshJobRef('front')
      if(far&&fullStage)explicitRefs.add(fullStage)
      if(!free&&s.track==='band'&&cameraFacesHouse(camera)&&setRef&&houseRef&&explicitRefs.has(setRef)&&explicitRefs.size<3)explicitRefs.add(houseRef)
      // Com a câmera voltada para o palco, a foto da plateia nunca entra em cenas de cantor ou banda (evita público atrás das costas deles).
      if((s.track==='singer'||s.track==='band')&&!cameraFacesHouse(camera)&&angle!=='crowd'&&angle!=='edge'&&houseRef)explicitRefs.delete(houseRef)
      // A banda aparece atrás do cantor: sem a prancha e a foto do palco completo, o gerador inventa outros músicos.
      const bandRef=p.automation?.config.withBand===false?undefined:freshJobRef('band')??p.references.find(r=>r.role==='band')?.id
      const withBand=!!bandRef&&!story&&(s.track==='singer'||s.track==='band')&&layout.entities.some(e=>e.kind==='musician')
      if(withBand){
        explicitRefs.add(bandRef)
        const side=cameraFacesHouse(camera)?'rear':angle?SHOT_ANGLES[angle].photo:'front'
        const cast=freshJobRef(side)??freshJobRef('front')
        // A foto de outro lado do palco puxaria a cena de volta para aquele ângulo.
        if(angle&&s.track==='singer')for(const key of ['front','left','right','rear']){const other=p.automation?.references.find(r=>r.key===key)?.referenceId;if(other&&other!==cast)explicitRefs.delete(other)}
        if(s.track==='singer'&&cast&&!p.references.some(r=>r.role==='camera'&&explicitRefs.has(r.id)))explicitRefs.add(cast)
      }
      const hasActiveLook=Boolean(p.automation?.references.some(j=>['singer','singer2','duo','band'].includes(j.key)&&j.referenceId&&explicitRefs.has(j.referenceId)))
      // A foto do palco vazio e o guia (câmera em cima do palco) punham o fã, gigante, no vão entre o palco e a grade.
      if(s.track==='audience'&&setRef&&houseRef&&explicitRefs.has(houseRef))explicitRefs.delete(setRef)
      const hasSet=!!layout.backdropRefId&&explicitRefs.has(layout.backdropRefId)||p.references.some(r=>explicitRefs.has(r.id)&&(r.role==='stage'||r.role==='camera'))
      const hasCrowd=p.automation?.config.audience??layout.entities.some(e=>e.kind==='audience')
      const place=far?stageFarPrompt(hasCrowd):free?hasSet?FREE_PLACE_PROMPT:'':hasSet?locationPrompt(s.track,!!houseRef&&explicitRefs.has(houseRef),hasCrowd,cameraFacesHouse(camera),story,!!angle||closeOnPerformer(layout,camera,s.track),angle):''
      const hasBandRef=p.references.some(r=>r.role==='band'&&explicitRefs.has(r.id))
      // Vale também para B-roll do Chat ou escrito à mão; só cede quando alguém anexou a foto do cantor, da banda ou do palco completo.
      const brollLock=broll&&!far&&!brollMayShowPerformance(p.automation?.config.presentation)&&!p.references.some(r=>explicitRefs.has(r.id)&&(r.role==='singer'||r.role==='band'||r.role==='camera'))
      const objectNames=(p.automation?.references??[]).filter(j=>isObjectReferenceKey(j.key)&&j.referenceId&&explicitRefs.has(j.referenceId)).map(j=>j.title)
      const shown=stageForScene(layout,s,p.references.filter(r=>explicitRefs.has(r.id)))
      // B-roll automático mostra o lugar, não o palco marcado: a foto do cenário basta, e o guia puxaria de volta o plano aberto.
      // Na beira do palco o cantor sai da marca dele, e o guia o poria de volta no microfone.
      const useGuide=!(far&&explicitRefs.size)&&!(story&&explicitRefs.size)&&!(broll&&shown.note&&explicitRefs.size)&&!(s.track==='audience'&&explicitRefs.size)&&!(angle==='edge'&&explicitRefs.size)
      const registeredGuide=useGuide?flowImagesRegistry.registerImage({projectId:p.flowProjectId!,localPath:guideFile(p,shown.layout,camera),name:'Guia espacial · '+camera.name,type:'cenario',origin:'project_folder',approvalStatus:'approved',reusable:true,uploadRightsConsented:true}):null
      const ids:string[]=registeredGuide?[registeredGuide.id]:[]
      for(const rid of explicitRefs){
        const r=p.references.find(r=>r.id===rid);if(!r)throw new Error('Referência ausente no Preview.')
        const ref=flowImagesRegistry.registerImage({projectId:p.flowProjectId!,localPath:r.path,name:r.name,type:r.role==='singer'?'cantor':r.role==='band'?'banda':r.role==='stage'||r.role==='camera'?'cenario':'objeto',origin:'project_folder',approvalStatus:'approved',reusable:true,uploadRightsConsented:true})
        if(!ids.includes(ref.id))ids.push(ref.id)
      }
      const before=new Set(flowVideoRepository.getBatch(batch.id)?.scenes.map(x=>x.id))
      const after=flowVideoQueueService.addScene(batch.id,{mode:'image_only',surface:'images',imagePrompt:s.imagePrompt+place+(hasActiveLook?WARDROBE_LOCK_PROMPT:'')+(objectNames.length?objectPrompt(objectNames):'')+REALISM_PROMPT+cameraPrompt(s.track,angle,story,withBand,hasCrowd)+(brollLock?brollLockPrompt(p.automation?.config.presentation):'')+(withBand||hasBandRef?bandPrompt(layout):'')+shown.note+(useGuide?'\n'+spatialPrompt(shown.layout,camera):'')+directorRulesPrompt(fixedRules,{track:s.track,story:story&&!(free&&hasCrowd),wholeStage:far}),videoPrompt:s.videoPrompt,refOverrides:{selectionMode:'exact',includeIds:ids,excludeIds:[]},settings:{aspectRatio:'16:9',imageVariants:1,imageModel:p.imageModel??null}})
      const found=after?.scenes.find(x=>!before.has(x.id))
      if(!found)throw new Error('Falha ao reservar a cena no Flow.')
      s.generation={id:randomUUID(),inputRevision:s.inputRevision,flowSceneId:found.id,status:'queued'}
      created.push(found.id);save(p)
    }
    await flowVideoQueueService.startBatch(batch.id,{onlySceneIds:created,confirmedPaidRun,bulk:created.length>1})
    } catch(err){const latest=read(id);for(const s of latest.scenes){if(s.generation&&created.includes(s.generation.flowSceneId)){const remote=flowVideoRepository.getScene(s.generation.flowSceneId);const safeFail=remote?.status==='failed'||(remote?.status==='draft'&&!remote.jobs.length);s.generation.status=safeFail?'failed':'uncertain';s.generation.error=err instanceof Error?err.message:String(err)}}save(latest);throw err}
    return syncPreview(id)
  }finally{active.delete(id)}
}

/** Prepare one independent visual continuity package. Only untouched musical cuts can be replaced. */
/** Cenas que a pessoa já mexeu; cortes vazios da música não contam. */
export const hasManualDirection=(p:PreviewProject)=>p.scenes.some(s=>s.locked||s.inputRevision!==1||s.images.length||s.generation||s.imagePrompt||s.videoPrompt||s.referenceIds.length||s.motion.length||!/^Corte \d+$/.test(s.title))

export async function startAutomaticPreview(id:string,expected:number,config:PreviewAutomaticConfig,confirmedPaidRun:boolean,uploadConsent:boolean,fromShow=false):Promise<PreviewProject>{
  if(!confirmedPaidRun||!uploadConsent)throw new Error('Confirme a geração de imagens e o direito de uso das referências.')
  config=fitPresentation(config)
  if(active.has(id)||automaticWorkers.has(id))throw new Error('Já existe uma produção automática em andamento.')
  const p=syncPreview(id);checkRevision(p,expected)
  if(p.showId&&!fromShow)throw new Error('Esta música faz parte de um show. Aprove a ideia na primeira música do show.')
  if(p.automation)throw new Error('Este Preview já tem uma produção automática. Retome-a ou crie outro Preview.')
  if(hasManualDirection(p))throw new Error('Este Preview já contém direção manual. Crie um novo Preview para não sobrescrever suas cenas.')
  const source=projectRepository.get(p.sourceProjectId)
  if(!source)throw new Error('Projeto musical não encontrado.')
  const main=readArtistCastForChannel(source.channelId)
  const second=config.formation==='duo'&&config.secondaryChannelId?readArtistCastForChannel(config.secondaryChannelId):null
  if(config.formation==='duo'&&(!second||second.channelId===source.channelId))throw new Error('Selecione o segundo cantor registrado, diferente do primeiro.')
  if(config.formation==='duo'){
    // Montagem que nunca foi ouvida (idle) segue com os dois cantando juntos.
    const voices=readPreviewVoices(projectDir(id),id)
    if(voices.status!=='idle'&&(voices.status!=='confirmed'||voices.secondaryChannelId!==config.secondaryChannelId))throw new Error('Confira quem canta cada trecho antes de criar as imagens.')
  }
  if(config.withBand&&!main?.bandMembers.length)throw new Error('Cadastre a formação e instrumentos da banda no perfil do artista antes de gerar.')
  if(config.imageModel!==undefined)p.imageModel=config.imageModel??null
  p.sourceChannelId=source.channelId
  const old=stage(p,p.layoutId),layout=normalizeStageLayout(structuredClone(old));layout.id=randomUUID()
  const getSource=(role:PreviewReference['role'],file:string|null|undefined,name:string,existingIds:string[]=[])=>{
    const existing=p.references.find(r=>existingIds.includes(r.id)&&r.role===role&&fs.existsSync(r.path))
    if(existing)return existing.id
    if(file&&fs.existsSync(file))return addReference(p,file,name,role).id
    const imported=p.references.find(r=>r.role===role&&fs.existsSync(r.path))
    return imported?.id
  }
  const primary=layout.entities.find(e=>e.kind==='singer')
  if(!primary)throw new Error('Adicione o cantor ao StageSheet antes de gerar.')
  if(layout.entities.filter(e=>e.kind==='singer').length>2)throw new Error('O modo automático aceita um ou dois cantores no StageSheet.')
  if(!tellsStory(config.presentation)&&!layout.entities.some(e=>e.kind==='prop'&&/microfone/i.test(e.name)))layout.entities.push({id:randomUUID(),name:'Microfone',kind:'prop',position:{x:primary.position.x,y:clampCoord(primary.position.y-.4,-100,100),z:0},height:1.45,rotation:0,locked:false,referenceIds:[]})
  const primaryId=getSource('singer',main?.characterSheetPath??main?.primaryPhotoPath,'Identidade · '+primary.name,primary.referenceIds)
  if(!primaryId)throw new Error('Importe o CharacterSheet ou foto oficial do cantor em Cenário e câmeras.')
  let secondaryId:string|undefined
  if(second){
    let entity=layout.entities.filter(e=>e.kind==='singer')[1]
    const secondName=normalizeStageName(second.stageName,'Cantor')
    if(entity&&normalizeStageName(entity.name,'Cantor')!==secondName)throw new Error('O segundo cantor do StageSheet é diferente do canal escolhido.')
    if(!entity){
      entity={id:randomUUID(),name:secondName,kind:'singer',position:{...primary.position,x:clampCoord(primary.position.x+2,-100,100)},rotation:primary.rotation,height:primary.height,locked:false,referenceIds:[]}
      layout.entities.push(entity)
    }
    // Never substitute the primary singer's identity for the second singer.
    secondaryId=entity.referenceIds.map(id=>p.references.find(r=>r.id===id&&r.role==='singer'&&r.id!==primaryId&&fs.existsSync(r.path))).find(Boolean)?.id
    const file=second.characterSheetPath??second.primaryPhotoPath
    if(!secondaryId&&file&&fs.existsSync(file))secondaryId=addReference(p,file,'Identidade · '+second.stageName,'singer').id
    if(!secondaryId)throw new Error('Cadastre a foto ou CharacterSheet oficial do segundo cantor.')
    if(!entity.referenceIds.includes(secondaryId))entity.referenceIds.push(secondaryId)
    const props=layout.entities.filter(e=>e.kind==='prop'&&/microfone/i.test(e.name))
    if(props.length<2)layout.entities.push({id:randomUUID(),name:normalizeStageName('Microfone · '+second.stageName,'Microfone'),kind:'prop',position:{x:entity.position.x,y:clampCoord(entity.position.y-.4,-100,100),z:0},rotation:0,height:1.45,locked:false,referenceIds:[]})
  }else if(layout.entities.filter(e=>e.kind==='singer').length!==1)throw new Error('O StageSheet tem mais de um cantor; selecione a formação dupla ou ajuste o mapa.')
  if(!config.withBand&&layout.entities.some(e=>e.kind==='musician'&&e.locked))throw new Error('Há músicos travados no StageSheet. Destrave ou selecione apresentação com banda.')
  if(!config.withBand)layout.entities=layout.entities.filter(e=>e.kind!=='musician')
  if(config.withBand&&!layout.entities.some(e=>e.kind==='musician')){
    layout.entities.push(...defaultStage(randomUUID,[],main!.bandMembers).entities.filter(e=>e.kind==='musician'))
  }
  const bandId=config.withBand?getSource('band',main?.bandSheetPath,'Identidade · banda',layout.entities.filter(e=>e.kind==='musician').flatMap(e=>e.referenceIds)):undefined
  if(config.withBand&&!bandId)throw new Error('Importe o BandSheet oficial antes de gerar o novo look da banda.')
  if(!config.audience&&layout.entities.some(e=>e.kind==='audience'&&e.locked))throw new Error('Destrave a plateia do mapa ou habilite plateia na apresentação.')
  if(!config.audience)layout.entities=layout.entities.filter(e=>e.kind!=='audience')
  // Keep every user-placed camera; provide missing wide perspectives before adding detail views.
  if(layout.cameras.length<4){
    for(const camera of defaultStage(randomUUID,[],[]).cameras.slice(layout.cameras.length))layout.cameras.push(camera)
  }
  if(tellsStory(config.presentation))layout.entities=layout.entities.filter(e=>!(e.kind==='prop'&&/microfone/i.test(e.name)))
  addDetailCameras(layout,config.audience)
  const validatedLayout=StageLayoutSchema.parse(normalizeStageLayout(layout))
  validateLayout(p,validatedLayout)
  p.layouts.push(validatedLayout);p.layoutId=validatedLayout.id;p.mode='automatic'
  const references=referencePlan(config,validatedLayout,main,second,{main:primaryId,second:secondaryId,band:bandId,
    stage:validatedLayout.backdropRefId??undefined,
    microphone:validatedLayout.entities.filter(e=>e.kind==='prop'&&/microfone/i.test(e.name)).flatMap(e=>e.referenceIds).find(r=>p.references.some(x=>x.id===r&&x.role==='object'))
  })
  const stageJob=references.find(r=>r.key==='stage')!
  if(!tellsStory(config.presentation))stageJob.prompt+=' Fixed equipment positions, in meters relative to the stage center: '+validatedLayout.entities.filter(e=>e.kind!=='audience').map(e=>e.name+': X='+e.position.x+', Y='+e.position.y).join('; ')+'. For the empty set render equipment only, no performers.'
  p.automation={config,status:'analyzing',phase:'analyzing',references,sceneReferences:{},...(config.autoReview===false?{}:{imageReview:{limit:extraImageLimit(p.duration),used:0,references:{},scenes:{}}})}
  save(p,true);launchAutomatic(id);return p
}

export const MANUAL_SONG='Esta música já tem cenas feitas à mão. Apague essas cenas para o show criar as dela.'
/** As outras músicas do show usam uma cópia do visual da principal; trocar só aqui deixaria o show com duas roupas. */
function assertOwnVisual(a:PreviewProject['automation']){
  if(a?.showVisual)throw new Error('O visual do show muda só na música que define o visual. Abra essa música para trocar.')
}
/** Copia para esta montagem as referências da música principal do show; devolve o ID novo de cada uma. */
function copySharedReferences(p:PreviewProject,lead:PreviewProject,ids:Iterable<string>):Map<string,string>{
  const copies=new Map<string,string>()
  for(const id of new Set(ids)){
    const from=lead.references.find(r=>r.id===id)
    if(!from||!fs.existsSync(from.path))throw new Error('Uma imagem do visual do show não foi encontrada na primeira música.')
    copies.set(id,addReference(p,from.path,from.name,from.role).id)
  }
  return copies
}
/** Música de um show: começa com o palco, a roupa e as referências prontas da música principal. Nada do visual vai de novo ao Flow. */
export function startSharedAutomaticPreview(id:string,lead:PreviewProject,config:PreviewAutomaticConfig):PreviewProject{
  if(active.has(id)||automaticWorkers.has(id))throw new Error('Já existe uma produção automática em andamento.')
  const p=syncPreview(id),shared=lead.automation
  if(p.automation)throw new Error('Esta música já começou.')
  if(hasManualDirection(p))throw new Error(MANUAL_SONG)
  if(!shared||shared.references.some(j=>j.status!=='ready'||!j.referenceId))throw new Error('O visual da primeira música ainda não está pronto.')
  const layout=structuredClone(stage(lead,lead.layoutId))
  const placed=[...layout.entities.flatMap(e=>e.referenceIds),...layout.cameras.map(c=>c.photoRefId),layout.backdropRefId].filter((r):r is string=>!!r)
  const copies=copySharedReferences(p,lead,[...shared.references.flatMap(j=>[j.referenceId!,...j.sourceIds]),...placed])
  layout.id=randomUUID()
  for(const e of layout.entities)e.referenceIds=e.referenceIds.map(r=>copies.get(r)!)
  for(const c of layout.cameras)if(c.photoRefId)c.photoRefId=copies.get(c.photoRefId)!
  if(layout.backdropRefId)layout.backdropRefId=copies.get(layout.backdropRefId)!
  validateLayout(p,layout)
  p.layouts.push(layout);p.layoutId=layout.id;p.mode='automatic';p.scenes=[]
  p.imageModel=lead.imageModel;p.aiProvider=lead.aiProvider
  const references=shared.references.map((j):PreviewReferenceJob=>({
    key:j.key,title:j.title,role:j.role,prompt:j.prompt,dependencies:[...j.dependencies],sourceIds:j.sourceIds.map(r=>copies.get(r)!),...(j.cameraId?{cameraId:j.cameraId}:{}),
    status:'ready',referenceId:copies.get(j.referenceId!)!,historyReferenceIds:[copies.get(j.referenceId!)!],
  }))
  p.automation={config,status:'analyzing',phase:'analyzing',references,sceneReferences:{},showVisual:Object.fromEntries(shared.references.map(j=>[j.key,j.referenceId!])),
    ...(config.autoReview===false?{}:{imageReview:{limit:extraImageLimit(p.duration),used:0,references:{},scenes:{}}})}
  // A conferência já aconteceu na música principal.
  for(const j of references)acceptReference(p,j)
  save(p,true);launchAutomatic(id);return p
}
/** Traz da música principal só as referências pedidas. Cenas travadas ficam como estão. */
export function replaceSharedReferences(id:string,lead:PreviewProject,keys:readonly string[]):PreviewProject{
  const p=syncPreview(id),a=p.automation
  if(!a||!keys.length)return p
  if(active.has(id)||automaticWorkers.has(id)||p.scenes.some(s=>['queued','running','uncertain'].includes(s.generation?.status??'')))throw new Error('Espere as imagens desta música terminarem para trocar o visual.')
  assertVideosIdle(id)
  const from=lead.automation!.references.filter(j=>keys.includes(j.key))
  const copies=copySharedReferences(p,lead,from.map(j=>j.referenceId!))
  for(const source of from){
    const job=a.references.find(j=>j.key===source.key)
    if(!job)continue
    recordReferenceHistory(job,job.referenceId)
    job.referenceId=copies.get(source.referenceId!)!;job.prompt=source.prompt;job.status='ready';job.error=undefined;job.failedAttempts=undefined;job.retryAt=undefined
    recordReferenceHistory(job,job.referenceId)
    clearSupersededConceptFields(a.config.concept,job.key)
    acceptReference(p,job)
    a.showVisual={...a.showVisual,[job.key]:source.referenceId!}
  }
  cleanScenesForChangedReferences(p,keys)
  if(a.phase!=='frames')return save(p,true)
  bindGeneratedReferences(p,a.status==='review'?'review':'paused')
  return p
}

function recordReferenceHistory(job:PreviewReferenceJob,refId:string|undefined){
  if(!refId)return
  job.historyReferenceIds=job.historyReferenceIds??[]
  if(!job.historyReferenceIds.includes(refId))job.historyReferenceIds.push(refId)
}
function registerAutomaticRef(p:PreviewProject,r:PreviewReference){
  return flowImagesRegistry.registerImage({projectId:p.flowProjectId!,localPath:r.path,name:r.name,type:r.role==='singer'?'cantor':r.role==='band'?'banda':r.role==='stage'||r.role==='camera'?'cenario':'objeto',origin:'project_folder',approvalStatus:'approved',reusable:true,uploadRightsConsented:true}).id
}
function syncReferenceJobs(p:PreviewProject){
  let changed=false
  for(const job of p.automation!.references){
    if(job.referenceId&&!job.historyReferenceIds?.includes(job.referenceId)){recordReferenceHistory(job,job.referenceId);changed=true}
    if(!job.flowSceneId||job.status==='ready')continue
    const scene=flowVideoRepository.getScene(job.flowSceneId)
    if(!scene||scene.projectId!==p.flowProjectId||scene.batchId!==p.flowBatchId||scene.mode!=='image_only'){
      if(job.status!=='uncertain'){job.status='uncertain';job.error='Cena de referência indisponível para reconciliação.';changed=true}
      continue
    }
    const asset=scene.assets.find(a=>a.kind==='generated_image'&&a.approvalStatus!=='rejected'&&fs.existsSync(a.filePath))
    if(asset){
      try{
        const created=addReference(p,asset.filePath,job.title,job.role)
        recordReferenceHistory(job,created.id)
        if(job.pendingParents&&Object.keys(job.pendingParents).length){
          job.versionParents={...(job.versionParents??{}),[created.id]:{...job.pendingParents}}
        }
        job.pendingParents=undefined
        if(job.pendingRegenerate){
          job.pendingRegenerate=undefined
          job.referenceId=undefined
          job.flowSceneId=undefined
          job.status='waiting'
          job.error=undefined
        }else{
          job.referenceId=created.id
          job.status='ready'
          job.error=undefined
        }
        // A imagem saiu: a próxima falha começa com a cota cheia de novas tentativas.
        job.failedAttempts=undefined
        job.retryAt=undefined
        changed=true;continue
      }catch{/* wait for the file to finish downloading */}
    }
    const mapped=resolveRemoteImageStatus(scene,false,active.has(p.id),true,job.status==='waiting'?'queued':job.status)
    const status:PreviewReferenceJob['status']=mapped==='cancelled'?'failed':mapped
    if(job.pendingRegenerate&&status==='failed'){
      job.pendingRegenerate=undefined
      job.pendingParents=undefined
      job.referenceId=undefined
      job.flowSceneId=undefined
      job.status='waiting'
      job.error=undefined
      changed=true
      continue
    }
    if(status!==job.status){job.status=status;job.error=scene.errorMessage??undefined;if(status==='failed')job.pendingParents=undefined;changed=true}
  }
  if(changed)save(p)
}
async function queueReferenceWave(p:PreviewProject,jobs:PreviewReferenceJob[],fixedRules:readonly string[]){
  const batch=ensureFlow(p),layout=stage(p,p.layoutId),created:string[]=[]
  try{
    for(const job of jobs){
      let prompt=job.prompt
      const parents:Record<string,string>={}
      for(const k of job.dependencies){
        const depId=p.automation!.references.find(j=>j.key===k)!.referenceId!
        parents[k]=depId
      }
      const ids=[...job.sourceIds,...Object.values(parents)]
      const registered=ids.map(id=>{const r=p.references.find(r=>r.id===id);if(!r)throw new Error('Referência anterior ausente.');return registerAutomaticRef(p,r)})
      if(job.cameraId){
        const camera=layout.cameras.find(c=>c.id===job.cameraId)!
        if(!camera)throw new Error('Câmera de referência não encontrada.')
        registered.push(flowImagesRegistry.registerImage({projectId:p.flowProjectId!,localPath:guideFile(p,layout,camera),name:'Guia espacial · '+camera.name,type:'cenario',origin:'project_folder',approvalStatus:'approved',reusable:true,uploadRightsConsented:true}).id)
        // Só nas fotos com o elenco no palco: nas folhas de rosto, objeto e cenário vazio a regra traria gente e lugar.
        prompt+='\n'+spatialPrompt(layout,camera)+directorRulesPrompt(fixedRules,{track:'broll',wholeStage:true})
      }
      const before=new Set(flowVideoRepository.getBatch(batch.id)?.scenes.map(s=>s.id))
      const after=flowVideoQueueService.addScene(batch.id,{mode:'image_only',surface:'images',imagePrompt:prompt,videoPrompt:'',refOverrides:{selectionMode:'exact',includeIds:[...new Set(registered)],excludeIds:[]},settings:{aspectRatio:'16:9',imageVariants:1,imageModel:p.imageModel??null}})
      const scene=after?.scenes.find(s=>!before.has(s.id))
      if(!scene)throw new Error('Falha ao reservar referência no Flow.')
      job.flowSceneId=scene.id;job.pendingParents=Object.keys(parents).length?parents:undefined;job.status='queued';job.retryAt=undefined;created.push(scene.id);save(p)
    }
    await flowVideoQueueService.startBatch(batch.id,{onlySceneIds:created,confirmedPaidRun:true,bulk:created.length>1})
  }catch(err){
    const latest=read(p.id)
    for(const job of latest.automation!.references.filter(j=>j.flowSceneId&&created.includes(j.flowSceneId))){
      const scene=flowVideoRepository.getScene(job.flowSceneId!)
      const safeFail=scene?.status==='failed'||(scene?.status==='draft'&&!scene.jobs.length)
      job.status=safeFail?'failed':'uncertain';job.error=err instanceof Error?err.message:String(err)
    }
    save(latest);throw err
  }
}
/** Troca cada versão antiga e ficha oficial já substituída pela referência ativa atual; referências manuais não mudam. */
function currentReferenceVersions(a:PreviewAutomation,ids:string[]):string[]{
  return replaceSupersededReferences(a,ids)
}
/** Remove cláusulas vencidas da ideia inicial (e descrições antigas de figurino em motion/videoPrompt) nas cenas afetadas pela referência alterada. */
function cleanScenesForChangedReferences(p:PreviewProject,changedKeys:readonly string[]){
  const a=p.automation
  if(!a||!changedKeys.length)return
  const keySet=new Set(changedKeys)
  const wardrobeChanged=keySet.has('singer')||keySet.has('singer2')||keySet.has('duo')||keySet.has('band')
  for(const s of p.scenes){
    if(s.locked)continue
    const planned=a.sceneReferences[s.id]??[]
    const touches=planned.some(k=>keySet.has(k))
      ||(keySet.has('singer')||keySet.has('singer2')||keySet.has('duo'))&&s.track==='singer'
      ||keySet.has('band')&&(s.track==='band'||s.track==='singer')
      ||keySet.has('stage')
    if(!touches)continue
    const cleaned=stripStaleConceptFromScenePrompt(s.imagePrompt,changedKeys)
    if(cleaned!==s.imagePrompt)s.imagePrompt=cleaned
    const preserveProps=s.track==='broll'&&!s.referenceIds.some(rid=>{const role=p.references.find(r=>r.id===rid)?.role;return role==='singer'||role==='band'})
    const cleanText=(text:string)=>{
      const step1=stripStaleConceptFromScenePrompt(text,changedKeys)
      return wardrobeChanged?stripWardrobeAndIdentityDescriptions(step1,{preserveProps}):step1
    }
    const cleanedVideo=cleanText(s.videoPrompt)
    if(cleanedVideo!==s.videoPrompt)s.videoPrompt=cleanedVideo.slice(0,8000)
    if(s.motion.length){
      s.motion=s.motion.map(m=>{
        const cleanedAction=cleanText(m.action).slice(0,1000)
        return cleanedAction===m.action?m:{...m,action:cleanedAction}
      })
    }
  }
}
/**
 * Quando uma referência base muda antes dos frames começarem (etapa Visual), dependentes
 * gerados com a versão antiga não podem permanecer prontos — ou restauram uma versão histórica
 * compatível, ou voltam para a fila de regeneração antes de qualquer cena nascer.
 */
function reconcileDependentsBeforeFrames(p:PreviewProject,changedKey:string):boolean{
  const a=p.automation!
  const dependents=dependentReferenceJobs(a.references,changedKey)
  if(!dependents.length)return false
  const validIds=new Set(p.references.map(r=>r.id))
  let invalidated=false
  for(const dep of dependents){
    dep.prompt=stripConceptClausesForReferenceChange(dep.prompt,changedKey)
    const matching=findMatchingHistoricalDependentVersion(a.references,dep,validIds)
    if(matching){
      recordReferenceHistory(dep,dep.referenceId)
      dep.referenceId=matching
      dep.status='ready'
      dep.error=undefined
      dep.failedAttempts=undefined
      dep.retryAt=undefined
      dep.pendingRegenerate=undefined
      continue
    }
    if(dep.status==='queued'||dep.status==='running'){
      dep.pendingRegenerate=true
      invalidated=true
      continue
    }
    if(dep.referenceId||dep.flowSceneId||isReferenceDependentStale(a.references,dep)){
      recordReferenceHistory(dep,dep.referenceId)
      dep.pendingRegenerate=undefined
      dep.pendingParents=undefined
      dep.referenceId=undefined
      dep.flowSceneId=undefined
      dep.status='waiting'
      dep.error=undefined
      dep.failedAttempts=undefined
      dep.retryAt=undefined
      invalidated=true
    }
  }
  return invalidated
}
function bindGeneratedReferences(p:PreviewProject,forceTarget?:PreviewAutomation['afterReferences']){
  const a=p.automation!,layout=structuredClone(stage(p,p.layoutId))
  layout.id=randomUUID()
  const lookup=(key:string)=>a.references.find(r=>r.key===key)?.referenceId
  const singers=layout.entities.filter(e=>e.kind==='singer')
  singers.forEach((e,i)=>{const r=lookup(i?'singer2':'singer');if(r)e.referenceIds=[r]})
  for(const e of layout.entities){const r=e.kind==='musician'?lookup('band'):e.kind==='prop'&&/microfone/i.test(e.name)?lookup('microphone'):undefined;if(r)e.referenceIds=[r]}
  layout.backdropRefId=lookup('stage')??null
  layout.cameras.slice(0,4).forEach((c,i)=>c.photoRefId=lookup(['front','left','right','rear'][i])??null)
  p.layouts.push(layout);p.layoutId=layout.id
  const first=forceTarget===undefined&&a.afterReferences===undefined
  for(const s of p.scenes){
    if(s.locked)continue
    const planned=(a.sceneReferences[s.id]??[]).map(lookup).filter((r):r is string=>!!r)
    // Depois da primeira montagem, só a versão trocada é substituída: o que foi escolhido à mão em cada cena fica.
    const nextRefs=planned.length&&(first||!s.referenceIds.length)?planned:currentReferenceVersions(a,s.referenceIds)
    const refsChanged=!same(s.referenceIds,nextRefs)
    if(layout.cameras.some(c=>c.id===s.cameraId))s.layoutId=layout.id
    s.referenceIds=nextRefs
    if(planned.length)s.exactReferences=true
    if(refsChanged&&s.images.length>0)s.inputRevision++
  }
  const target=forceTarget??a.afterReferences??'frames'
  a.afterReferences=undefined
  a.phase='frames'
  a.status=target==='review'?'review':target==='paused'?'paused':'frames'
  a.error=undefined
  a.interrupted=false
  save(p,true)
}
/** A IA que escreve as cenas, ligada na abertura do app com os provedores conectados. */
let sceneWriter:((input:SceneWriterInput)=>Promise<SceneWriterResult>)|null=null
export function setPreviewSceneWriter(writer:typeof sceneWriter){sceneWriter=writer}
let imageReviewer:PreviewImageReviewer|null=null
export function setPreviewImageReviewer(reviewer:PreviewImageReviewer|null){imageReviewer=reviewer}
/**
 * Pergunta à IA e grava a resposta no plano lido de novo: enquanto ela confere, a pessoa pode mudar a montagem.
 * Duas falhas seguidas e a produção segue sem conferir esta etapa; o motivo aparece na tela.
 */
async function askImageReview(p:PreviewProject,kind:'references'|'scenes',progress:{done:number;total:number},images:Record<string,string>,ask:()=>ReturnType<PreviewImageReviewer['scenes']>):Promise<PreviewProject>{
  p.automation!.imageReview!.checking={kind,...progress};save(p)
  let flags:Awaited<ReturnType<typeof ask>>|null=null,reason=''
  try{flags=await ask()}catch(err){reason=err instanceof Error?err.message:String(err)}
  const live=read(p.id),r=live.automation!.imageReview!
  r.checking=undefined
  if(flags){
    r.failures=undefined
    if(kind==='references')recordReferenceReview(live,images,flags)
    else recordSceneReview(live,images,flags)
  }else{
    r.failures=(r.failures??0)+1
    if(r.failures>=2){r.failures=undefined;r.skipped={...r.skipped,[kind]:reason}}
  }
  return save(live)
}
/** Confere o visual antes de ele servir de modelo para as cenas. Devolve se ainda há o que fazer nesta etapa. */
async function reviewReferences(id:string):Promise<boolean>{
  let p=read(id)
  const reviewer=imageReviewer,r=p.automation!.imageReview
  // Referência refeita a pedido da pessoa é decisão dela.
  if(!r||!reviewer||p.automation!.afterReferences!==undefined)return false
  const jobs=r.skipped?.references?[]:referencesToReview(p)
  if(jobs.length)p=await askImageReview(p,'references',{done:0,total:jobs.length},Object.fromEntries(jobs.map(j=>[j.key,j.referenceId!])),()=>reviewer.references(p,jobs))
  const a=p.automation!
  // A pessoa mexeu no visual enquanto a IA conferia: o próximo ciclo decide com o estado novo.
  if(a.phase!=='references'||a.afterReferences!==undefined||a.references.some(j=>j.status!=='ready'))return true
  const again=prepareReferenceRedos(p)
  if(again.length){
    for(const job of again){recordReferenceHistory(job,job.referenceId);job.referenceId=undefined;job.flowSceneId=undefined;job.status='waiting';job.error=undefined;job.failedAttempts=undefined;job.retryAt=undefined}
    save(p,true);return true
  }
  // Não chegou ao resultado: parar aqui evita criar todas as cenas com o modelo errado.
  if(referencesForPerson(p).length){a.status='paused';save(p);return true}
  return jobs.length>0
}
/** Com todas as cenas prontas, confere em lotes, refaz as que saíram com defeito e confere só as refeitas. */
async function reviewScenes(id:string):Promise<boolean>{
  const p=read(id),reviewer=imageReviewer,r=p.automation!.imageReview
  if(!r||!reviewer)return false
  const waiting=r.skipped?.scenes?[]:scenesToReview(p)
  if(waiting.length){
    const batch=waiting.slice(0,REVIEW_BATCH),total=Object.keys(p.automation!.sceneReferences).length
    await askImageReview(p,'scenes',{done:Math.max(0,total-waiting.length),total},Object.fromEntries(batch.map(s=>[s.id,displayImage(s)!.id])),()=>reviewer.scenes(p,batch))
    return true
  }
  const ids=prepareSceneRedos(p,3)
  save(p,ids.length>0)
  if(!ids.length)return false
  await generatePreviewImages(id,p.revision,ids,true,true,true)
  return true
}
function setAutomaticFailure(id:string,err:unknown){
  const p=read(id);if(!p.automation)return
  p.automation.status='failed';p.automation.error=err instanceof Error?err.message:String(err);save(p)
}
/** Próximas referências que já podem ser enviadas; vazio enquanto uma onda está em andamento ou uma nova tentativa ainda espera. */
function nextReferenceWave(a:PreviewAutomation,onlyKeys?:ReadonlySet<string>):PreviewReferenceJob[]{
  const scope=onlyKeys?a.references.filter(j=>onlyKeys.has(j.key)):a.references
  if(scope.some(j=>j.status==='queued'||j.status==='running'))return []
  const now=Date.now()
  return scope.filter(j=>j.status==='waiting'&&(j.retryAt??0)<=now&&j.dependencies.every(k=>a.references.some(r=>r.key===k&&r.status==='ready'))).slice(0,3)
}
/**
 * Cria as imagens do visual enquanto a IA escreve as cenas: elas dependem só da ideia e do mapa.
 * Falha ou pausa apenas encerra os envios; a fase de referências confere o estado e avisa depois do texto pronto.
 */
async function sendReferencesWhileWriting(id:string,writing:Promise<unknown>):Promise<void>{
  let finished=false
  const end=writing.then(()=>{finished=true},()=>{finished=true})
  try{
    while(!finished&&!pauseRequested.has(id)){
      if(finished||pauseRequested.has(id))return
      const fixedRules=await savedRules(id)
      if(finished||pauseRequested.has(id))return
      const p=read(id),a=p.automation!
      syncReferenceJobs(p)
      const retry=retryFailedReferences(p)
      if(retry.retried)save(p)
      if(a.references.every(j=>j.status==='ready')||retry.exhausted.length||a.references.some(j=>j.status==='uncertain'))return
      const next=nextReferenceWave(a)
      if(next.length)await queueReferenceWave(p,next,fixedRules)
      let timer:ReturnType<typeof setTimeout>|undefined
      await Promise.race([end,new Promise<void>(resolve=>{timer=setTimeout(resolve,1800);timer.unref?.()})])
      clearTimeout(timer)
    }
  }catch{/* o estado de cada referência já foi gravado; a fase de referências trata */}
}
async function advanceAutomatic(id:string){
  // Uma cena pedida pelo usuário está sendo enviada: tenta de novo no próximo ciclo.
  if(active.has(id))return
  let p=syncPreview(id),a=p.automation!
  if(!automationRunning(a))return
  if(pauseRequested.has(id)){a.status='paused';save(p);return}
  if(a.phase==='analyzing'){
    active.add(id)
    try{
      let plan=getFlowMusicSnapshot(p.sourceProjectId,p.trackId).plan
      if(!plan)plan=await analyzeFlowMusic({projectId:p.sourceProjectId,trackId:p.trackId,language:'auto',maxCutSec:8})
      p=read(id);a=p.automation!
      const captions=resolvePreviewCaptions(p.sourceProjectId,p.trackId,p.duration,plan)
      if(captions.length)p.captions=captions
      let drafts=automaticScenes(p,plan,a.config,stage(p,p.layoutId),captions,usableVoiceTurns(readPreviewVoices(projectDir(id),id)))
      if(sceneWriter){
        a.direction={total:drafts.length,written:0,writing:true};save(p)
        const progress=(written:number)=>{const live=read(id);if(live.automation?.direction){live.automation.direction.written=written;save(live)}}
        let done:SceneWriterResult,images:Promise<void>=Promise.resolve(),start=()=>{}
        const started=new Promise<void>(resolve=>{start=resolve})
        const writing=sceneWriter({project:p,scenes:drafts,config:a.config,layout:stage(p,p.layoutId),onStart:start,onProgress:progress})
        void started.then(()=>{images=sendReferencesWhileWriting(id,writing)})
        // O envio em andamento termina antes de qualquer outra etapa mexer no plano.
        try{try{done=await writing}finally{await images}}
        catch(err){const live=read(id);if(live.automation){live.automation.direction=undefined;save(live)}throw err}
        drafts=done.scenes
        p=read(id);a=p.automation!
        a.direction={total:drafts.length,written:done.written,provider:done.provider,memories:done.memories}
      }
      p.scenes=[]
      for(const {draft,keys} of drafts){validateScene(p,draft);const s=makeScene(draft);s.exactReferences=true;p.scenes.push(s);a.sceneReferences[s.id]=keys}
      a.phase='references';a.status=pauseRequested.has(id)?'paused':'references';save(p,true)
    }finally{active.delete(id)}
    return
  }
  if(a.phase==='references'){
    syncReferenceJobs(p)
    const targetSet=a.regenerateTargets?.length?new Set(a.regenerateTargets):undefined
    const scoped=targetSet?a.references.filter(j=>targetSet.has(j.key)):a.references
    // Imagem sem confirmação nunca é reenviada sozinha: pode duplicar job e cobrança.
    if(a.references.some(j=>j.status==='uncertain')){
      if(targetSet){a.regenerateTargets=undefined;save(p)}
      throw new Error('Uma referência não foi concluída. Confira o estado no Flow e retome quando estiver pronto.')
    }
    // Recusa do Flow não derruba o visual: a referência volta para a fila e é tentada de novo com espera crescente.
    const retry=retryFailedReferences(p,targetSet)
    if(retry.retried)save(p)
    if(retry.exhausted.length){
      if(targetSet){a.regenerateTargets=undefined;save(p)}
      throw new Error(referenceFailureMessage(retry.exhausted))
    }
    if(scoped.some(j=>j.status==='queued'||j.status==='running'))return
    if(scoped.every(j=>j.status==='ready')){
      if(targetSet){
        a.regenerateTargets=undefined
        if(!a.references.every(j=>j.status==='ready')){
          const target=a.afterReferences==='review'?'review':'paused'
          a.afterReferences=undefined
          a.status=target
          a.error=undefined
          a.interrupted=false
          save(p)
          return
        }
        save(p)
      }
      if(!await reviewReferences(id))bindGeneratedReferences(read(id));return
    }
    const wave=nextReferenceWave(a,targetSet)
    if(!wave.length){
      // Uma nova tentativa ainda espera a hora: o ciclo volta depois, sem parar a produção nem pedir ação à pessoa.
      if(scoped.some(j=>j.status==='waiting'&&(j.retryAt??0)>Date.now()))return
      if(targetSet){a.regenerateTargets=undefined;save(p)}
      throw new Error('Não foi possível resolver as dependências das referências.')
    }
    active.add(id)
    try{
      const fixedRules=await savedRules(id)
      if(pauseRequested.has(id))return
      p=read(id)
      const liveTargets=p.automation!.regenerateTargets?.length?new Set(p.automation!.regenerateTargets):undefined
      const next=nextReferenceWave(p.automation!,liveTargets)
      if(next.length){
        try{
          await queueReferenceWave(p,next,fixedRules)
        }catch(err){
          const live=read(id)
          const sentKeys=new Set(next.map(j=>j.key))
          const sentJobs=live.automation?.references.filter(j=>sentKeys.has(j.key))??[]
          // Falha limpa de envio (safeFail, sem 'uncertain') entra na mesma fila de novas tentativas automáticas.
          if(!sentJobs.length||sentJobs.some(j=>j.status!=='failed'))throw err
          const retry=retryFailedReferences(live,sentKeys)
          if(retry.retried)save(live)
          if(retry.exhausted.length){
            if(liveTargets&&live.automation){live.automation.regenerateTargets=undefined;save(live)}
            throw new Error(referenceFailureMessage(retry.exhausted))
          }
        }
      }
    }finally{active.delete(id)}
    return
  }
  if(settleSceneRedos(p))save(p,true)
  if(p.scenes.some(s=>['queued','running'].includes(s.generation?.status??'')))return
  // Só as cenas do plano que o usuário confirmou e que nunca tiveram imagem. Cena refeita ou criada depois espera o clique dele.
  // Uma cena que falhou ou ficou sem confirmação não para as outras: ela fica marcada para o usuário revisar depois.
  const next=automaticFrameQueue(p).slice(0,3)
  if(!next.length&&p.scenes.some(s=>s.generation?.status==='uncertain'))throw new Error('Há imagem sem confirmação do Flow. Use "Conferir no Flow" para terminar.')
  if(!next.length){
    if(p.scenes.length>0&&p.scenes.every(s=>!s.images.length)&&p.scenes.some(s=>['failed','cancelled'].includes(s.generation?.status??''))){
      throw new Error('Nenhuma cena foi concluída no Flow. Confira a conexão ou a cota e retome a produção.')
    }
    if(await reviewScenes(id))return
    p=read(id);a=p.automation!
    a.status='review';a.error=undefined;save(p);return
  }
  await generatePreviewImages(id,p.revision,next.map(s=>s.id),true,true,true)
}
function launchAutomatic(id:string){
  if(automaticWorkers.has(id))return
  automaticWorkers.add(id);pauseRequested.delete(id)
  const tick=async()=>{
    try{await advanceAutomatic(id)}catch(err){try{setAutomaticFailure(id,err)}catch{/* project removed */}}
    try{
      const p=read(id)
      if(automationRunning(p.automation)){const timer=setTimeout(tick,1800);timer.unref?.();return}
    }catch{/* project unavailable */}
    automaticWorkers.delete(id);pauseRequested.delete(id)
  }
  const timer=setTimeout(tick,0);timer.unref?.()
}
export function pauseAutomaticPreview(id:string,expected:number):PreviewProject{
  const p=read(id);checkRevision(p,expected)
  if(!p.automation||!automationRunning(p.automation))return p
  pauseRequested.add(id)
  if(!active.has(id)){p.automation.status='paused';save(p)}
  return p
}
export function resumeAutomaticPreview(id:string,expected:number,confirmedPaidRun:boolean,uploadConsent:boolean):PreviewProject{
  if(!confirmedPaidRun||!uploadConsent)throw new Error('Confirme a retomada da geração e uso das referências.')
  if(active.has(id)||automaticWorkers.has(id))throw new Error('Aguarde a etapa atual finalizar.')
  const p=syncPreview(id),a=p.automation;checkRevision(p,expected)
  if(!a||a.status==='review')throw new Error('Não existe produção automática pendente.')
  syncReferenceJobs(p)
  // Uncertain submissions must be reconciled against real provider evidence, never duplicated.
  if(a.references.some(j=>j.status==='uncertain')||p.scenes.some(s=>s.generation?.status==='uncertain')&&!automaticFrameQueue(p).length)throw new Error('Há imagem sem confirmação do Flow. Use "Conferir no Flow" antes de continuar.')
  // Continuar é uma nova ordem da pessoa: cada referência recomeça com a cota cheia de tentativas e sem espera.
  for(const j of a.references){
    j.failedAttempts=undefined
    j.retryAt=undefined
    if(j.status==='failed'){j.status='waiting';j.flowSceneId=undefined;j.error=undefined}
  }
  for(const s of p.scenes.filter(s=>['failed','cancelled'].includes(s.generation?.status??'')))s.generation=null
  // Continuar aceita o visual que a IA apontou e dá nova chance à conferência que não respondeu.
  for(const j of referencesForPerson(p))acceptReference(p,j)
  if(a.imageReview){a.imageReview.checking=undefined;a.imageReview.skipped=undefined;a.imageReview.failures=undefined}
  a.regenerateTargets=undefined
  a.status=a.phase;a.error=undefined;a.interrupted=false;save(p);launchAutomatic(id);return p
}

export function finishAutomaticPreview(id:string,expected:number):PreviewProject{
  if(active.has(id)||automaticWorkers.has(id))throw new Error('Pause e aguarde a etapa atual antes de encerrar.')
  const p=syncPreview(id);checkRevision(p,expected)
  if(!p.automation)return p
  syncReferenceJobs(p)
  if(p.automation.references.some(r=>['queued','running','uncertain'].includes(r.status))||p.scenes.some(s=>['queued','running','uncertain'].includes(s.generation?.status??'')))throw new Error('Aguarde as gerações enviadas ou reconcilie-as no Flow antes de encerrar.')
  p.automation.status='review';p.automation.interrupted=false;p.automation.error=undefined;p.automation.afterReferences=undefined;p.automation.regenerateTargets=undefined
  if(p.automation.phase==='references'){
    // Sem novos envios: cada referência volta à última versão pronta e, se nunca ficou pronta, à foto oficial de origem.
    const a=p.automation,known=(id:string|undefined)=>!!id&&p.references.some(r=>r.id===id)
    for(const j of a.references)if(!j.referenceId){
      const last=[...(j.historyReferenceIds??[])].reverse().find(known)
      if(last){j.referenceId=last;j.status='ready';j.error=undefined}
    }
    for(const s of p.scenes){
      const keys=a.sceneReferences[s.id]
      if(s.locked||!keys)continue
      s.referenceIds=s.referenceIds.length?currentReferenceVersions(a,s.referenceIds):[...new Set(keys.flatMap(k=>{const j=a.references.find(r=>r.key===k);return j?.referenceId?[j.referenceId]:j?.sourceIds.filter(known)??[]}))].slice(0,3+MAX_SCENE_OBJECTS)
      if(!s.referenceIds.length)s.exactReferences=false
    }
  }
  return save(p,true)
}

/**
 * Volta uma montagem já iniciada para a etapa Ideia (editável), preservando a música, as vozes,
 * o palco e a ideia anterior (para comparar, ajustar ou pedir outra totalmente diferente).
 * Não apaga arquivos já gravados em disco.
 */
export function resetAutomaticToIdea(id:string,expected:number):PreviewProject{
  if(active.has(id)||automaticWorkers.has(id))throw new Error('Pause e aguarde a etapa atual terminar antes de refazer a ideia.')
  const p=syncPreview(id);checkRevision(p,expected)
  const a=p.automation
  if(!a)return p
  syncReferenceJobs(p)
  if(a.references.some(r=>['queued','running','uncertain'].includes(r.status))||p.scenes.some(s=>['queued','running','uncertain'].includes(s.generation?.status??''))){
    throw new Error('Aguarde as imagens em andamento terminarem ou confira as pendentes no Flow antes de refazer a ideia.')
  }
  assertVideosIdle(id)
  if(p.showId&&hasShow(p.showId)){
    const show=readShow(p.showId)
    if(show.leadId!==p.id)throw new Error('A ideia do show só pode ser refeita na música principal.')
    if(show.images==='running'||show.videos.status==='running'||show.proof?.status==='running'){
      throw new Error('Pause o show antes de refazer a ideia.')
    }
    if(show.songs.some(sid=>sid!==p.id&&Boolean(readPreviewPlan(sid).automation))){
      throw new Error('Outras músicas do show já usam este visual. Para começar do zero, crie outro show.')
    }
  }

  // Separa referências geradas nesta tentativa das fichas oficiais e importações manuais.
  const sourceIds=new Set(a.references.flatMap(j=>j.sourceIds))
  const generatedRefIds=new Set(
    a.references
      .flatMap(j=>[j.referenceId,...(j.historyReferenceIds??[])])
      .filter((rid):rid is string=>Boolean(rid&&!sourceIds.has(rid))),
  )
  p.references=p.references.filter(r=>!generatedRefIds.has(r.id))
  const validRefIds=new Set(p.references.map(r=>r.id))
  const stripGenerated=(layout:StageLayout)=>{
    for(const e of layout.entities)e.referenceIds=e.referenceIds.filter(rid=>validRefIds.has(rid))
    for(const c of layout.cameras)if(c.photoRefId&&!validRefIds.has(c.photoRefId))c.photoRefId=null
    if(layout.backdropRefId&&!validRefIds.has(layout.backdropRefId))layout.backdropRefId=null
  }
  for(const oldLayout of p.layouts)stripGenerated(oldLayout)

  const currentLayout=stage(p,p.layoutId)
  const restoredLayout=structuredClone(currentLayout)
  restoredLayout.id=randomUUID()
  stripGenerated(restoredLayout)
  const sourceFor=(key:string)=>(a.references.find(j=>j.key===key)?.sourceIds??[]).filter(rid=>validRefIds.has(rid))
  const singers=restoredLayout.entities.filter(e=>e.kind==='singer')
  if(singers[0]&&!singers[0].referenceIds.length)singers[0].referenceIds=sourceFor('singer')
  if(singers[1]&&!singers[1].referenceIds.length)singers[1].referenceIds=sourceFor('singer2')
  const bandSources=sourceFor('band')
  if(bandSources.length){
    for(const m of restoredLayout.entities.filter(e=>e.kind==='musician')){
      if(!m.referenceIds.length)m.referenceIds=[...bandSources]
    }
  }
  const validatedLayout=StageLayoutSchema.parse(normalizeStageLayout(restoredLayout))
  validateLayout(p,validatedLayout)
  p.layouts.push(validatedLayout)
  p.layoutId=validatedLayout.id

  // Restaura concept.json com as escolhas e a ideia aprovada para que a pessoa edite, converse ou peça "Outra ideia".
  const { concept: approvedIdea, ...rawConfig }=a.config
  const cleanConfig=PreviewAutomaticConfigSchema.parse(rawConfig)
  const cFile=path.join(projectDir(id),'concept.json')
  const existingConcept=tryReadJsonDurable<Record<string,unknown>>(cFile)??{}
  writeJsonDurable(cFile,{
    previous:null,
    messages:[],
    provider:null,
    basis:[],
    ...existingConcept,
    config:cleanConfig,
    idea:approvedIdea??null,
    ideaConfig:approvedIdea?cleanConfig:null,
  })

  p.scenes=[]
  p.automation=undefined
  p.flowBatchId=null
  const saved=save(p,true)

  if(p.showId&&hasShow(p.showId)){
    const show=readShow(p.showId)
    show.images='idle'
    delete show.directedOrder
    delete show.notes[p.id]
    writeShow(show)
  }
  return saved
}

/**
 * Atualiza o prompt de uma referência visual pela conversa com a IA, inclusive enquanto a etapa Visual
 * está em andamento, pausada ou parada por falha.
 */
export function updateAutomaticReferencePrompt(
  id:string,
  expected:number,
  input:{key:string;prompt?:string;adjustment?:string},
):{project:PreviewProject;title:string}{
  if(active.has(id))throw new Error('Aguarde o envio atual para o Flow terminar antes de editar a referência.')
  const p=syncPreview(id);checkRevision(p,expected)
  const a=p.automation
  if(!a)throw new Error('Este Preview não possui referências de produção automática.')
  assertOwnVisual(a)
  if(a.phase==='analyzing')throw new Error('Aguarde a análise da música terminar antes de editar referências.')
  syncReferenceJobs(p)
  const target=a.references.find(j=>j.key===input.key)
  if(!target)throw new Error(`Referência "${input.key}" não encontrada na produção automática.`)
  if(['queued','running','uncertain'].includes(target.status))throw new Error('Aguarde esta referência terminar ou confira no Flow antes de editar o texto.')
  if(input.prompt?.trim()){
    target.prompt=input.prompt.trim().slice(0,8000)
    target.customOverride=true
  }else if(input.adjustment?.trim()){
    target.prompt=applyReferenceRevisionNote(target.prompt,target.key,input.adjustment)
    target.customOverride=true
  }else{
    throw new Error(`Nenhum texto informado para "${target.title}".`)
  }
  clearSupersededConceptFields(a.config.concept,target.key)
  for(const dep of dependentReferenceJobs(a.references,target.key)){
    dep.prompt=stripConceptClausesForReferenceChange(dep.prompt,target.key)
  }
  // Texto novo, tentativas novas: quem falhou volta para a fila na hora, com a cota cheia.
  target.failedAttempts=undefined
  target.retryAt=undefined
  if(target.status==='failed'){target.status='waiting';target.flowSceneId=undefined;target.error=undefined}
  return {project:save(p,false),title:target.title}
}

export async function regenerateAutomaticReference(id:string,expected:number,input:PreviewReferenceRegenerateInput):Promise<PreviewProject>{
  if(!input.confirmedPaidRun||!input.uploadConsent)throw new Error('Confirme a regeneração da referência e o direito de uso das imagens.')
  if(active.has(id))throw new Error('Aguarde o envio atual para o Flow terminar antes de regenerar a referência.')
  const p=syncPreview(id);checkRevision(p,expected)
  const a=p.automation
  if(!a)throw new Error('Este Preview não possui referências de produção automática.')
  assertOwnVisual(a)
  if(a.phase==='analyzing')throw new Error('Aguarde a análise da música terminar antes de regenerar referências.')
  syncReferenceJobs(p)
  const target=a.references.find(j=>j.key===input.key)
  if(!target)throw new Error('Referência da produção não encontrada.')
  if(['queued','running','uncertain'].includes(target.status))throw new Error('Aguarde esta referência terminar ou reconcilie-a no Flow antes de regenerar.')
  if(p.scenes.some(s=>['queued','running','uncertain'].includes(s.generation?.status??'')))throw new Error('Pause novos envios e aguarde os frames em andamento terminarem antes de regenerar uma referência.')
  if(a.references.some(j=>j.status==='uncertain'))throw new Error('Há referência sem confirmação. Reconcilie-a no Flow antes de regenerar.')
  const failedUpstream=target.dependencies.map(k=>a.references.find(r=>r.key===k)).find(dep=>dep?.status==='failed')
  if(failedUpstream)throw new Error(`Regenere primeiro a referência base "${failedUpstream.title}" que falhou.`)
  const allDependents=dependentReferenceJobs(a.references,target.key)
  const dependents=input.includeDependents?allDependents:[]
  const otherFailed=a.references.some(j=>j.key!==target.key&&!dependents.some(d=>d.key===j.key)&&j.status==='failed')
  const wasReview=a.status==='review'
  backfillDependentParentsBeforeChange(a.references,target.key,target.referenceId)
  if(input.prompt?.trim()){
    target.prompt=input.prompt.trim().slice(0,8000)
    target.customOverride=true
  }else if(input.adjustment?.trim()){
    target.prompt=applyReferenceRevisionNote(target.prompt,target.key,input.adjustment)
    target.customOverride=true
  }else if(target.referenceId){
    target.customOverride=true
  }
  if(target.customOverride){
    clearSupersededConceptFields(a.config.concept,target.key)
    for(const dep of allDependents)dep.prompt=stripConceptClausesForReferenceChange(dep.prompt,target.key)
    cleanScenesForChangedReferences(p,[target.key,...dependents.map(d=>d.key)])
  }
  const resetJob=(job:PreviewReferenceJob)=>{
    recordReferenceHistory(job,job.referenceId)
    if(job.status==='queued'||job.status==='running'){
      job.pendingRegenerate=true
      return
    }
    job.pendingRegenerate=undefined
    job.pendingParents=undefined
    job.referenceId=undefined
    job.flowSceneId=undefined
    job.status='waiting'
    job.error=undefined
    job.failedAttempts=undefined
    job.retryAt=undefined
  }
  resetJob(target)
  const resetKeys=[target.key]
  const runnableResetKeys=new Set<string>([target.key])
  for(const dep of dependents){
    if(dep.status!=='waiting'||dep.referenceId||dep.flowSceneId){
      resetJob(dep)
      resetKeys.push(dep.key)
      const blockedByOtherFailed=dep.dependencies.some(k=>!runnableResetKeys.has(k)&&a.references.find(r=>r.key===k)?.status==='failed')
      if(!blockedByOtherFailed)runnableResetKeys.add(dep.key)
    }
  }
  if(otherFailed||a.regenerateTargets?.length){
    a.regenerateTargets=[...new Set([...(a.regenerateTargets??[]),...runnableResetKeys])]
  }
  a.phase='references'
  a.status='references'
  a.afterReferences=wasReview?'review':'paused'
  a.error=undefined
  a.interrupted=false
  pauseRequested.delete(id)
  save(p,true)
  launchAutomatic(id)
  return p
}

export function selectAutomaticReferenceVersion(id:string,expected:number,key:string,referenceId:string):PreviewProject{
  if(active.has(id))throw new Error('Aguarde o envio atual terminar antes de trocar a versão da referência.')
  const p=syncPreview(id);checkRevision(p,expected)
  const a=p.automation
  if(!a)throw new Error('Este Preview não possui referências de produção automática.')
  assertOwnVisual(a)
  const job=a.references.find(j=>j.key===key)
  if(!job)throw new Error('Referência da produção não encontrada.')
  if(['queued','running','uncertain'].includes(job.status))throw new Error('Aguarde esta referência terminar antes de trocar a versão.')
  if(p.scenes.some(s=>['queued','running','uncertain'].includes(s.generation?.status??'')))throw new Error('Pause novos envios e aguarde os frames em andamento terminarem antes de trocar a versão.')
  recordReferenceHistory(job,job.referenceId)
  const allowed=new Set(job.historyReferenceIds??[])
  if(!allowed.has(referenceId)||!p.references.some(r=>r.id===referenceId))throw new Error('Versão de referência indisponível para este item.')
  if(job.referenceId===referenceId&&job.status==='ready')return p
  const prevRefId=job.referenceId
  backfillDependentParentsBeforeChange(a.references,job.key,prevRefId)
  job.referenceId=referenceId
  job.status='ready'
  job.error=undefined
  job.failedAttempts=undefined
  job.retryAt=undefined
  job.pendingRegenerate=undefined
  job.pendingParents=undefined
  job.customOverride=true
  clearSupersededConceptFields(a.config.concept,job.key)
  acceptReference(p,job)
  const preFrames=a.phase==='references'||(a.phase==='frames'&&p.scenes.every(s=>s.images.length===0))
  const allDependents=dependentReferenceJobs(a.references,job.key)
  for(const dep of allDependents)dep.prompt=stripConceptClausesForReferenceChange(dep.prompt,job.key)
  cleanScenesForChangedReferences(p,[job.key])
  if(preFrames){
    const invalidated=reconcileDependentsBeforeFrames(p,job.key)
    if(invalidated){
      a.phase='references'
      a.status='paused'
      a.afterReferences='paused'
      return save(p,true)
    }
  }
  if(a.phase==='frames'||a.status==='review'){
    bindGeneratedReferences(p,a.status==='review'?'review':'paused')
    return p
  }
  return save(p,true)
}

export function importAutomaticReference(id:string,expected:number,key:string,file:string):PreviewProject{
  if(active.has(id))throw new Error('Aguarde o envio atual terminar antes de importar uma referência.')
  const p=syncPreview(id);checkRevision(p,expected)
  const a=p.automation
  if(!a)throw new Error('Este Preview não possui referências de produção automática.')
  assertOwnVisual(a)
  if(a.phase==='analyzing')throw new Error('Aguarde a análise da música terminar antes de importar referências.')
  const job=a.references.find(j=>j.key===key)
  if(!job)throw new Error('Referência da produção não encontrada.')
  if(['queued','running','uncertain'].includes(job.status))throw new Error('Aguarde esta referência terminar ou reconcilie-a no Flow antes de substituí-la.')
  if(p.scenes.some(s=>['queued','running','uncertain'].includes(s.generation?.status??'')))throw new Error('Pause novos envios e aguarde os frames em andamento terminarem antes de importar uma referência.')
  const prevRefId=job.referenceId
  backfillDependentParentsBeforeChange(a.references,job.key,prevRefId)
  recordReferenceHistory(job,prevRefId)
  const imported=addReference(p,file,`${job.title} (PC)`,job.role)
  recordReferenceHistory(job,imported.id)
  job.referenceId=imported.id
  if(job.dependencies.length){
    const currentDeps:Record<string,string>={}
    for(const k of job.dependencies){
      const depId=a.references.find(r=>r.key===k)?.referenceId
      if(depId)currentDeps[k]=depId
    }
    if(Object.keys(currentDeps).length){
      job.versionParents={...(job.versionParents??{}),[imported.id]:currentDeps}
    }
  }
  job.flowSceneId=undefined
  job.status='ready'
  job.error=undefined
  job.failedAttempts=undefined
  job.retryAt=undefined
  job.pendingRegenerate=undefined
  job.pendingParents=undefined
  job.customOverride=true
  clearSupersededConceptFields(a.config.concept,job.key)
  acceptReference(p,job)
  const preFrames=a.phase==='references'||(a.phase==='frames'&&p.scenes.every(s=>s.images.length===0))
  const allDependents=dependentReferenceJobs(a.references,job.key)
  for(const dep of allDependents)dep.prompt=stripConceptClausesForReferenceChange(dep.prompt,job.key)
  cleanScenesForChangedReferences(p,[job.key])
  if(preFrames){
    const invalidated=reconcileDependentsBeforeFrames(p,job.key)
    if(invalidated){
      a.phase='references'
      a.status='paused'
      a.afterReferences='paused'
      return save(p,true)
    }
  }
  if(a.phase==='frames'||a.status==='review'){
    bindGeneratedReferences(p,a.status==='review'?'review':'paused')
    return p
  }
  return save(p,true)
}

export async function reconcilePreviewFlow(id:string,expected:number,confirmResetUnverified=false):Promise<PreviewProject>{
  await waitForAutomaticSend(id)
  if(active.has(id))throw new Error('Aguarde o envio atual terminar antes de reconciliar o Flow.')
  const p=syncPreview(id);checkRevision(p,expected)
  const uncertainRefs=(p.automation?.references??[]).filter(j=>j.status==='uncertain')
  const uncertainScenes=p.scenes.filter(s=>s.generation?.status==='uncertain')
  active.add(id)
  try{
    if(typeof flowVideoQueueService.reconcileSceneImage==='function'){
      for(const job of uncertainRefs){
        if(job.flowSceneId)await flowVideoQueueService.reconcileSceneImage(job.flowSceneId).catch(()=>'blocked_transient')
      }
      for(const scene of uncertainScenes){
        if(scene.generation?.flowSceneId)await flowVideoQueueService.reconcileSceneImage(scene.generation.flowSceneId).catch(()=>'blocked_transient')
      }
    }
  }finally{active.delete(id)}
  let updated=syncPreview(id)
  if(confirmResetUnverified){
    let changed=false
    for(const job of updated.automation?.references??[]){
      if(job.status!=='uncertain')continue
      if(job.flowSceneId&&typeof flowVideoQueueService.acknowledgeSceneReconciliation==='function'){
        flowVideoQueueService.acknowledgeSceneReconciliation(job.flowSceneId)
      }
      job.status='failed'
      job.flowSceneId=undefined
      job.error='Liberada após conferência no Flow. Clique em Retomar produção ou Regenerar.'
      changed=true
    }
    for(const scene of updated.scenes){
      if(scene.generation?.status!=='uncertain')continue
      if(scene.generation.flowSceneId&&typeof flowVideoQueueService.acknowledgeSceneReconciliation==='function'){
        flowVideoQueueService.acknowledgeSceneReconciliation(scene.generation.flowSceneId)
      }
      scene.generation=null
      changed=true
    }
    if(changed){
      if(updated.automation&&updated.automation.status==='failed')updated.automation.error=undefined
      save(updated,false)
      updated=syncPreview(id)
    }
  }
  const stillUncertain=(updated.automation?.references.some(j=>j.status==='uncertain')??false)||updated.scenes.some(s=>s.generation?.status==='uncertain')
  if(!stillUncertain&&updated.automation?.error){
    updated.automation.error=undefined
    save(updated,false)
  }
  return updated
}
