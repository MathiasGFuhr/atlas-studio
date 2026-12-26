import { beatLightsPrompt, REALISM_MOTION } from './sceneRealism'
import { buildSpecializedLtxPerformancePrompt, inferInstrumentLtxMode, normalizeLtxVersion } from '../aiStudio/ltxPerformancePromptEngine'
import type { ComfyBatchStatus, ComfyBatchView, ComfyJobStatus, ComfyTiming } from '../comfy'
import { PREVIEW_TRACKS, selectedImage, beatStage, crowdSinging, resolvePreviewVideoEngine, type PreviewProject, type PreviewScene, type PreviewTrack } from './contracts'
import { productionManifest } from './timeline'

/** `release`: o usuário conferiu no provedor e solta as cenas incertas. Nada é reenviado. */
export type PreviewVideoAction = 'start'|'pause'|'cancel'|'retry'|'deliver'|'release'
export type PreviewVideoStatus = 'waiting'|'queued'|'running'|'ready'|'failed'|'uncertain'|'skipped'
export type PreviewVideoFile = { path:string; url:string; duration:number; width:number; height:number; fps:number }
export interface PreviewComfyProgress {
  batchId:string
  batchStatus:ComfyBatchStatus
  managedRunpod:boolean
  message:string|null
  counts:ComfyBatchView['counts']
  createdAt?:string
  updatedAt?:string
  outputDir?:string
  timing?:ComfyTiming
}
export interface PreviewVideoScene {
  sceneId:string; number:number; title:string; track:PreviewTrack; engine:'comfy'|'flow'; start:number; end:number
  framePath:string; prompt:string; fingerprint:string; status:PreviewVideoStatus
  comfyJobStatus?:ComfyJobStatus
  video?:PreviewVideoFile; previousVideos?:PreviewVideoFile[]; error?:string
}
export interface PreviewVideoProduction {
  previewId:string; revision:number; status:'prepared'|'running'|'paused'|'failed'|'complete'|'uncertain'
  scenes:PreviewVideoScene[]; editorProjectId?:string; delivered?:boolean; error?:string
  /** Cenas já colocadas no Editor; `delivered` só vale com todas. */
  editorSceneIds?:string[]; editorError?:string
  /** Durable reservation; never repeat an ambiguous submission. */
  batch?:{engine:'comfy'|'flow'; token:string; id?:string; sceneIds:string[]; flowSceneIds?:Record<string,string>; location?:string; flowProjectId?:string}
  comfyProgress?:PreviewComfyProgress
  deliveryNumber:number
  comfyPreset?:string; flowModel?:string; comfySettingsKey?:string; flowSettingsKey?:string
}
const priority=(track:PreviewTrack)=>PREVIEW_TRACKS.findIndex(t=>t.id===track)
export function fullyCovered(scene:PreviewScene,scenes:PreviewScene[]):boolean {
  let cursor=scene.start
  for(const other of scenes.filter(s=>priority(s.track)<priority(scene.track)&&s.end>scene.start&&s.start<scene.end).sort((a,b)=>a.start-b.start)){
    if(other.start>cursor+1e-6)return false
    cursor=Math.max(cursor,other.end)
    if(cursor>=scene.end-1e-6)return true
  }
  return false
}

export function buildPreviewVideoPrompt(p:PreviewProject,s:PreviewScene,preset?:string):string {
  const duration=s.end-s.start
  const camera=p.layouts.find(l=>l.id===s.layoutId)?.cameras.find(c=>c.id===s.cameraId)
  const motion=s.motion.map(m=>`${m.start.toFixed(2)}–${m.end.toFixed(2)}s: ${m.camera}; ${m.action}`).join('\n')
  const direction=[s.videoPrompt.trim()||s.imagePrompt.trim()||s.title,motion].filter(Boolean).join('\n')
  const continuity='Animate the exact approved first frame. Preserve every visible identity, wardrobe, instrument, microphone, stage layout, lighting and spatial relationship. Do not relocate performers or create new people or props. Maintain a continuous shot and follow only the requested camera movement. '+REALISM_MOTION
  if(crowdSinging(s)){
    // O texto genérico de cena sem canto contradiz o coro que o áudio pede.
    const crowd=direction.replace(/Pure non-vocal[^.]*\./gi,'').trim()
    return [crowd,continuity,'The audience members already in the frame sing along together with the vocals heard in the provided audio: natural mouths opening and closing in time with the words, varied expressions, no exaggerated jaws. Any performer on stage stays distant or out of focus. When the vocals pause, the crowd closes their mouths and sways.',camera?`Starting camera: ${camera.name}.`:''].filter(Boolean).join('\n')
  }
  if(beatStage(s)){
    // O texto genérico de LipSync faria o cantor, minúsculo no palco, virar assunto da cena.
    const lights=/in time with the music/i.test(direction)?'':beatLightsPrompt(null)+'.'
    return [direction,continuity,lights,'Keep the whole distant stage in frame for the entire shot, never pushing in to the performers. The tiny performers move naturally; the crowd sways gently with the music.'].filter(Boolean).join('\n')
  }
  if(resolvePreviewVideoEngine(s)==='flow'){
    return [direction,continuity,s.track==='audience'?'Natural audience reactions timed to the musical energy; no invented dialogue.':s.track==='broll'?'Natural cinematic motion; no invented dialogue.':'',camera?`Starting camera: ${camera.name}.`:''].filter(Boolean).join('\n')
  }
  const vocals=(p.captions??[]).filter(c=>c.start<s.end&&c.end>s.start).map(c=>({startSec:Math.max(0,c.start-s.start),endSec:Math.min(duration,c.end-s.start)}))
  const hints=[s.title,s.videoPrompt,s.imagePrompt].join(' ')
  const mode=s.track==='band'?inferInstrumentLtxMode([hints]):(s.track==='singer'&&s.voice?s.voice==='both':/\b(dueto|duet)\b/i.test(hints))?'duet':/\b(fala|spoken|speech|narration)\b/i.test(hints)?'speech':'singing'
  const specialized=buildSpecializedLtxPerformancePrompt({mode,workflowPreset:normalizeLtxVersion(preset),generationDurationSec:duration,
    baseVisualPrompt:direction,cameraMotion:motion||undefined,cameraAngle:camera?.name,
    vocalIntervals:s.track==='singer'?(vocals.length?vocals:[{startSec:0,endSec:duration}]):[],
    experimentalIncludeLyrics:false})
  return [specialized.prompt,direction,continuity].filter(Boolean).join('\n')
}

export function planPreviewVideos(p:PreviewProject,preset?:string):PreviewVideoProduction {
  productionManifest(p)
  const scenes=[...p.scenes].sort((a,b)=>a.start-b.start||priority(a.track)-priority(b.track)||a.id.localeCompare(b.id)).map((s,i):PreviewVideoScene=>{
    const engine=resolvePreviewVideoEngine(s)
    const skipped=fullyCovered(s,p.scenes)
    const prompt=buildPreviewVideoPrompt(p,s,preset)
    const framePath=selectedImage(s)!.path
    return {sceneId:s.id,number:i+1,title:s.title,track:s.track,engine,start:s.start,end:s.end,framePath,prompt,
      fingerprint:JSON.stringify([p.masterPath,s.start,s.end,s.track,engine,selectedImage(s)!.id,s.layoutId,s.cameraId,prompt,engine==='comfy'?preset:null]),
      status:skipped?'skipped':'waiting'}
  })
  return {previewId:p.id,revision:p.revision,status:'prepared',scenes,deliveryNumber:1}
}
const COMFY_JOB_STAGE_LABEL:Partial<Record<ComfyJobStatus,string>>={
  pending:'Aguardando no Atlas',
  uploading:'Enviando arquivos',
  queued:'Na fila do ComfyUI',
  downloading:'Baixando vídeo',
}
export const previewVideoLabel=(s:PreviewVideoScene)=>{
  if(s.engine==='comfy'&&(s.status==='queued'||s.status==='running')&&s.comfyJobStatus){
    const stage=COMFY_JOB_STAGE_LABEL[s.comfyJobStatus]
    if(stage)return stage
  }
  return {waiting:'Aguardando vídeo',queued:'Vídeo na fila',running:'Gerando vídeo…',ready:'Vídeo pronto',failed:'Falha no vídeo',uncertain:'Verificar geração',skipped:'Coberta por outra cena'}[s.status]
}
