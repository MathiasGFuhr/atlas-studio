import { PREVIEW_TRACKS, crowdSinging, displayImage, resolvePreviewVideoEngine, toSceneDraft, type PreviewProject, type PreviewProductionManifest, type PreviewScene, type SceneDraft, selectedImage } from './contracts'
import type { PreviewVideoFile } from './videoProduction'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorClip, type EditorTimeline } from '../editor/types'

export function ensureSceneTiming(draft:SceneDraft,duration:number) {
  if(draft.start<0||draft.end>duration+.001||draft.end-draft.start<.05)throw new Error('Defina um intervalo válido dentro da música.')
  let prev=0
  for(const m of draft.motion){if(m.start<prev||m.end<=m.start||m.end>draft.end-draft.start+.001)throw new Error('Os movimentos devem seguir a ordem e a duração da cena.');prev=m.end}
}
/** Os movimentos são relativos à cena: quando a duração muda, acompanham na mesma proporção. */
export function retimeMotion(motion:SceneDraft['motion'],oldLength:number,newLength:number):SceneDraft['motion'] {
  if(oldLength<=0||Math.abs(newLength-oldLength)<=1e-7)return motion
  const at=(t:number)=>Math.max(0,Math.min(newLength,t*newLength/oldLength))
  return motion.map(m=>({...m,start:at(m.start),end:at(m.end)}))
}
/** Reparte os movimentos entre as duas metades de uma cena cortada em `cut` segundos do seu início. */
export function splitMotion(motion:SceneDraft['motion'],cut:number):[SceneDraft['motion'],SceneDraft['motion']] {
  return [
    motion.filter(m=>m.start<cut-.01).map(m=>({...m,end:Math.min(m.end,cut)})),
    motion.filter(m=>m.end>cut+.01).map(m=>({...m,start:Math.max(0,m.start-cut),end:m.end-cut})),
  ]
}
export function sceneAt(scenes:PreviewScene[],time:number) {
  return PREVIEW_TRACKS.map(t=>scenes.filter(s=>s.track===t.id&&s.start<=time&&s.end>time).sort((a,b)=>b.start-a.start)[0]).find(Boolean)
}
export const PREVIEW_GAP_TOLERANCE=.001
export const PREVIEW_SHORT_GAP_MAX=.25
export type PreviewGap={start:number;end:number}
export type PreviewGapRepair={gap:PreviewGap;sceneId:string;draft:SceneDraft}
const processingFrame=(s:PreviewScene)=>['queued','running','uncertain'].includes(s.generation?.status??'')
const approvedFrame=(s:PreviewScene)=>selectedImage(s)?.inputRevision===s.inputRevision

/** Coverage is the union of all four picture lanes, not the spaces in an individual lane. */
export function previewMontageGaps(project:PreviewProject):PreviewGap[]{
  const gaps:PreviewGap[]=[]
  let cursor=0
  for(const s of [...project.scenes].sort((a,b)=>a.start-b.start||a.end-b.end)){
    const start=Math.max(0,Math.min(project.duration,s.start)),end=Math.max(0,Math.min(project.duration,s.end))
    if(end<=start)continue
    if(start-cursor>PREVIEW_GAP_TOLERANCE)gaps.push({start:cursor,end:start})
    cursor=Math.max(cursor,end)
  }
  if(project.duration-cursor>PREVIEW_GAP_TOLERANCE)gaps.push({start:cursor,end:project.duration})
  return gaps
}
export function inspectPreviewMontage(project:PreviewProject){
  const gaps=previewMontageGaps(project)
  const processing=project.scenes.filter(processingFrame)
  const missing=project.scenes.filter(s=>!processingFrame(s)&&displayImage(s)?.inputRevision!==s.inputRevision)
  const unapproved=project.scenes.filter(s=>!processingFrame(s)&&displayImage(s)?.inputRevision===s.inputRevision&&!approvedFrame(s))
  const approvedCount=project.scenes.filter(approvedFrame).length
  const ready=project.scenes.length>0&&!processing.length&&!missing.length&&!unapproved.length&&!gaps.length&&approvedCount===project.scenes.length
  return {gaps,processing,missing,unapproved,approvedCount,ready,canApproveDisplayed:unapproved.length>0&&!missing.length&&!processing.length}
}
export function montageReady(project:PreviewProject):boolean{return inspectPreviewMontage(project).ready}

/** An explicitly requested repair can extend an already approved, editable adjacent scene.
 * Only short uncovered intervals are repaired; preserve the original absolute motion cues. */
export function planShortGapRepairs(project:PreviewProject):PreviewGapRepair[]{
  const scenes=project.scenes.map(s=>({...s}))
  const repairs:PreviewGapRepair[]=[]
  for(const gap of previewMontageGaps(project)){
    if(gap.end-gap.start>PREVIEW_SHORT_GAP_MAX+1e-8)continue
    const neighbors=scenes.filter(s=>!s.locked&&!processingFrame(s)&&approvedFrame(s)&&
      (Math.abs(s.end-gap.start)<=1e-8||Math.abs(s.start-gap.end)<=1e-8))
      .sort((a,b)=>Number(a.track==='singer')-Number(b.track==='singer')||Number(a.end!==gap.start)-Number(b.end!==gap.start)||a.id.localeCompare(b.id))
    for(const scene of neighbors){
      const extendsEnd=Math.abs(scene.end-gap.start)<=1e-8
      const start=extendsEnd?scene.start:gap.start,end=extendsEnd?gap.end:scene.end
      // Do not enlarge Flow cuts past its usual maximum; model-specific limits are still checked when preparing video.
      if(resolvePreviewVideoEngine(scene)==='flow'&&end-start>8+1e-8)continue
      if(scenes.some(s=>s.id!==scene.id&&s.track===scene.track&&s.start<end-.0001&&s.end>start+.0001))continue
      const shift=scene.start-start,draft={...toSceneDraft(scene),start,end,motion:scene.motion.map(m=>({...m,start:m.start+shift,end:m.end+shift}))}
      try{ensureSceneTiming(draft,project.duration)}catch{continue}
      repairs.push({gap,sceneId:scene.id,draft})
      Object.assign(scene,draft)
      break
    }
  }
  return repairs
}
/** Maior vídeo que o Flow gera. Cena mais longa recebe esse vídeo em câmera lenta. */
export const FLOW_VIDEO_MAX_SECONDS=8
/** Duração máxima de uma cena esticada para fechar um trecho vazio. */
const MAX_STRETCHED_SECONDS={flow:FLOW_VIDEO_MAX_SECONDS,comfy:12} as const
/** Fecha um trecho vazio de qualquer tamanho esticando as cenas ao lado; null quando elas não alcançam.
 * O cantor só estica em último caso: no trecho vazio normalmente não há voz. */
export function planGapClose(project:PreviewProject,gap:PreviewGap):PreviewGapRepair[]|null{
  const size=gap.end-gap.start
  const near=(edge:(s:PreviewScene)=>boolean)=>project.scenes.filter(s=>!s.locked&&!processingFrame(s)&&edge(s))
    .map(s=>({scene:s,room:MAX_STRETCHED_SECONDS[resolvePreviewVideoEngine(s)]-(s.end-s.start)}))
    .filter(n=>n.room>.01)
    .sort((a,b)=>Number(a.scene.track==='singer')-Number(b.scene.track==='singer')||b.room-a.room||a.scene.id.localeCompare(b.scene.id))
  const before=near(s=>Math.abs(s.end-gap.start)<=PREVIEW_GAP_TOLERANCE),after=near(s=>Math.abs(s.start-gap.end)<=PREVIEW_GAP_TOLERANCE)
  const stretch=(s:PreviewScene,start:number,end:number):PreviewGapRepair=>{
    const shift=s.start-start
    return {gap,sceneId:s.id,draft:{...toSceneDraft(s),start,end,motion:s.motion.map(m=>({...m,start:m.start+shift,end:m.end+shift}))}}
  }
  const fits=(n:{room:number})=>n.room>=size-1e-8
  const whole=[...before.filter(fits).map(n=>({...n,left:true})),...after.filter(fits).map(n=>({...n,left:false}))]
    .sort((a,b)=>Number(a.scene.track==='singer')-Number(b.scene.track==='singer'))[0]
  if(whole)return [whole.left?stretch(whole.scene,whole.scene.start,gap.end):stretch(whole.scene,gap.start,whole.scene.end)]
  for(const l of before)for(const r of after){
    if(l.room+r.room<size)continue
    const cut=gap.start+Math.min(l.room,Math.max(size/2,size-r.room))
    return [stretch(l.scene,l.scene.start,cut),stretch(r.scene,cut,r.scene.end)]
  }
  return null
}
/** Sobra mínima por baixo da cobertura: evita um quadro preto na troca. */
export const HIDDEN_HANDLE=.1
/** Com a folga do ComfyUI vira 4 s, o mínimo declarado do LTX-2.3. Tomada menor mantém parte da sobra escondida. */
export const MIN_TRIMMED_TAKE=3
/** Trecho da cena que continua visível quando as pontas ficam atrás de `covers`; null se nada aparece. */
export function visibleSpan(scene:{start:number;end:number},covers:readonly {start:number;end:number}[]):{start:number;end:number}|null{
  let start=scene.start,end=scene.end
  const sorted=[...covers].sort((a,b)=>a.start-b.start)
  for(const c of sorted)if(c.start<=start+1e-6&&c.end>start)start=c.end
  for(const c of sorted.sort((a,b)=>b.end-a.end))if(c.end>=end-1e-6&&c.start<end)end=c.start
  if(end-start<.05)return null
  start=Math.max(scene.start,start-HIDDEN_HANDLE);end=Math.min(scene.end,end+HIDDEN_HANDLE)
  const missing=Math.min(MIN_TRIMMED_TAKE,scene.end-scene.start)-(end-start)
  if(missing>0){
    const before=Math.min(start-scene.start,Math.max(missing/2,missing-(scene.end-end)))
    start-=before;end=Math.min(scene.end,end+missing-before)
  }
  return {start,end}
}
export type HiddenTrim={sceneId:string;draft:SceneDraft;seconds:number}
/** Pontas de LipSync e de banda que ninguém vê, por estarem atrás de outra faixa. Cenas travadas, em geração ou
 * com vídeo pronto (`keep`) ficam como estão: mudar o tempo delas obrigaria a pagar o vídeo de novo. */
export function planHiddenTrims(project:PreviewProject,keep:ReadonlySet<string>=new Set()):HiddenTrim[]{
  const level=(s:PreviewScene)=>PREVIEW_TRACKS.findIndex(t=>t.id===s.track)
  const trims:HiddenTrim[]=[]
  for(const s of project.scenes){
    if(!['singer','band'].includes(s.track)||s.locked||processingFrame(s)||keep.has(s.id))continue
    const span=visibleSpan(s,project.scenes.filter(o=>level(o)<level(s)&&o.start<s.end&&o.end>s.start))
    if(!span)continue
    const seconds=(s.end-s.start)-(span.end-span.start)
    if(seconds<.2)continue
    trims.push({sceneId:s.id,seconds,draft:{...toSceneDraft(s),...span,motion:retimeMotion(s.motion,s.end-s.start,span.end-span.start)}})
  }
  return trims
}
function asset(project:PreviewProject,id:string,kind:'audio'|'image',name:string,filePath:string,url:string):EditorAsset {
  return {id,projectId:project.id,kind,origin:'file',name,sourcePath:filePath,duration:kind==='audio'?project.duration:0,width:kind==='image'?1920:0,height:kind==='image'?1080:0,fps:0,hasAudio:kind==='audio',proxyStatus:'none',proxyPath:null,thumbsPath:null,thumbsCount:0,thumbsTileWidth:0,waveformPath:null,available:true,url,coverUrl:kind==='image'?url:null,createdAt:project.createdAt}
}
function clip(id:string,assetId:string,trackId:string,start:number,duration:number,sourceDuration:number|null,locked:boolean):EditorClip {
  return {id,assetId,trackId,start,inPoint:0,outPoint:duration,sourceDuration,volume:trackId==='master'?1:0,muted:trackId!=='master',fit:'cover',scale:1,opacity:1,fadeIn:0,fadeOut:0,effects:[],animation:{...EDITOR_DEFAULT_CLIP_ANIMATION},role:'media',effectId:null,text:null,locked}
}
export function projectTimeline(project:PreviewProject,videos:ReadonlyMap<string,PreviewVideoFile>=new Map()):{timeline:EditorTimeline;assets:Map<string,EditorAsset>} {
  const master=asset(project,'master','audio',project.name,project.masterPath,project.masterUrl)
  const assets=new Map([[master.id,master]])
  const clips:EditorClip[]=[clip('master','master','master',0,project.duration,project.duration,true)]
  for(const s of project.scenes){
    const image=displayImage(s);if(!image)continue
    const video=videos.get(s.id)
    const a:EditorAsset=video?{...asset(project,'video-'+s.id,'image',s.title,video.path,video.url),kind:'video',duration:video.duration,width:video.width,height:video.height,fps:video.fps,hasAudio:false,coverUrl:image.url}:asset(project,image.id,'image',s.title,image.path,image.url)
    assets.set(a.id,a)
    const placed=clip(s.id,a.id,s.track,s.start,s.end-s.start,video?.duration??null,s.locked)
    // A boca do cantor e do coro só bate com a música neste ponto.
    if(video&&(s.track==='singer'||crowdSinging(s)))placed.syncAnchorSec=s.start
    clips.push(placed)
  }
  return {assets,timeline:{aspect:'16:9',fps:30,tracks:[...PREVIEW_TRACKS.map(t=>({id:t.id,name:t.name,kind:'video' as const,muted:true,locked:false,hidden:false})),{id:'master',kind:'audio',name:'Música original',muted:false,locked:true,hidden:false}],clips,watermarks:[]}}
}

/** Pure dry-run manifest. A manifest is not authorization to submit paid jobs. */
export function productionManifest(project:PreviewProject):PreviewProductionManifest {
  if(project.approvedRevision!==project.revision||!montageReady(project))throw new Error('Aprove a revisão atual antes de montar o plano de produção.')
  return {schemaVersion:1,previewId:project.id,approvedRevision:project.revision,masterPath:project.masterPath,duration:project.duration,
    scenes:[...project.scenes].sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id)).map(s=>{
      const layout=project.layouts.find(l=>l.id===s.layoutId)
      if(!layout||!layout.cameras.some(c=>c.id===s.cameraId))throw new Error('Mapa ou câmera ausente.')
      return {sceneId:s.id,inputRevision:s.inputRevision,start:s.start,end:s.end,track:s.track,engine:resolvePreviewVideoEngine(s),framePath:selectedImage(s)!.path,layout,cameraId:s.cameraId,videoPrompt:s.videoPrompt,motion:s.motion}
    })}
}
