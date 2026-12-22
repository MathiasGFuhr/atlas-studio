import { PREVIEW_TRACKS, displayImage, resolvePreviewVideoEngine, type PreviewProject, type PreviewProductionManifest, type PreviewScene, type SceneDraft, selectedImage } from './contracts'
import type { PreviewVideoFile } from './videoProduction'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorClip, type EditorTimeline } from '../editor/types'

export function ensureSceneTiming(draft:SceneDraft,duration:number) {
  if(draft.start<0||draft.end>duration+.001||draft.end-draft.start<.05)throw new Error('Defina um intervalo válido dentro da música.')
  let prev=0
  for(const m of draft.motion){if(m.start<prev||m.end<=m.start||m.end>draft.end-draft.start+.001)throw new Error('Os movimentos devem seguir a ordem e a duração da cena.');prev=m.end}
}
export function sceneAt(scenes:PreviewScene[],time:number) {
  return PREVIEW_TRACKS.map(t=>scenes.filter(s=>s.track===t.id&&s.start<=time&&s.end>time).sort((a,b)=>b.start-a.start)[0]).find(Boolean)
}
export function montageReady(project:PreviewProject):boolean {
  if(!project.scenes.length || project.scenes.some(s=>selectedImage(s)?.inputRevision!==s.inputRevision||['queued','running','uncertain'].includes(s.generation?.status??'')))return false
  let end=0
  for(const s of [...project.scenes].sort((a,b)=>a.start-b.start)){
    if(s.start>end+.001)return false
    end=Math.max(end,s.end)
  }
  return end>=project.duration-.001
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
    assets.set(a.id,a);clips.push(clip(s.id,a.id,s.track,s.start,s.end-s.start,video?.duration??null,s.locked))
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
      return {sceneId:s.id,inputRevision:s.inputRevision,start:s.start,end:s.end,track:s.track,engine:resolvePreviewVideoEngine(s.track,s.engine),framePath:selectedImage(s)!.path,layout,cameraId:s.cameraId,videoPrompt:s.videoPrompt,motion:s.motion}
    })}
}
