import { REALISM_MOTION } from './sceneRealism'
import { buildPreviewComfyPrompt, formerSceneDirection, heldSceneDirections, orbitalSceneDirections } from './comfyPrompt'
import { stripWardrobeAndIdentityDescriptions } from './referenceConsistency'
import type { ComfyBatchStatus, ComfyBatchView, ComfyJobStatus, ComfyTiming } from '../comfy'
import { PREVIEW_TRACKS, selectedImage, resolvePreviewVideoEngine, type PreviewProject, type PreviewScene, type PreviewTrack } from './contracts'
import { productionManifest } from './timeline'

/** `release`: o usuário conferiu no provedor e solta as cenas incertas. Nada é reenviado. `requeue`: recoloca uma cena LipSync no final da fila do ComfyUI já em execução (nunca liga GPU nova). */
export type PreviewVideoAction = 'start'|'pause'|'cancel'|'retry'|'requeue'|'deliver'|'release'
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
/** Placa do último lote de lipsync concluído. `off` só com o encerramento confirmado pela RunPod. */
export interface PreviewComfyGpu { off:boolean; message?:string }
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
  editorSceneIds?:string[]; editorReplaceSceneIds?:string[]; editorError?:string
  /** Prova do show: só estas cenas saem agora. */
  only?:string[]
  /** Durable reservation; never repeat an ambiguous submission. */
  batch?:{engine:'comfy'|'flow'; token:string; id?:string; sceneIds:string[]; flowSceneIds?:Record<string,string>; location?:string; flowProjectId?:string}
  comfyProgress?:PreviewComfyProgress
  /** Último lote de lipsync concluído; mostra o encerramento da GPU enquanto o Flow continua. */
  comfyBatchId?:string; comfyGpu?:PreviewComfyGpu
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
  if(resolvePreviewVideoEngine(s)==='comfy')return buildPreviewComfyPrompt(p,s,preset)
  const camera=p.layouts.find(l=>l.id===s.layoutId)?.cameras.find(c=>c.id===s.cameraId)
  const hasPerformerRef=s.track==='singer'||s.track==='band'||s.referenceIds.some(rid=>{
    const role=p.references.find(r=>r.id===rid)?.role
    return role==='singer'||role==='band'
  })
  const clean=(text:string)=>stripWardrobeAndIdentityDescriptions(text,{preserveProps:s.track==='broll'&&!hasPerformerRef})
  const motion=s.motion.map(m=>{
    const body=[m.camera.trim(),clean(m.action)].filter(Boolean).join('; ')
    return body?`${m.start.toFixed(2)}–${m.end.toFixed(2)}s: ${body}`:''
  }).filter(Boolean).join('\n')
  const direction=[clean(s.videoPrompt.trim()||s.imagePrompt.trim())||s.title,motion].filter(Boolean).join('\n')
  const continuity='Animate the exact approved first frame. Preserve every visible identity, wardrobe, instrument, microphone, stage layout, lighting and spatial relationship. Do not relocate performers or create new people or props. Maintain a continuous shot and follow only the requested camera movement. '+REALISM_MOTION
  return [direction,continuity,s.track==='audience'?'Natural audience reactions timed to the musical energy; no invented dialogue.':s.track==='broll'?'Natural cinematic motion; no invented dialogue.':'',camera?`Starting camera: ${camera.name}.`:''].filter(Boolean).join('\n')
}

/** Marcas dos textos do ComfyUI anteriores: o longo (até 2.0.139), o de zoom na boca (até 2.0.160), o de câmera parada (2.0.161) e o de órbita no cantor / banda sem variação (até 2.0.176). */
const LONG_COMFY_PROMPT='Animate the exact approved first frame. Preserve every visible identity'
const ZOOM_COMFY_PROMPT='Animate the exact approved first frame in one continuous shot'
const STILL_COMFY_PROMPT='Bring the supplied opening frame to life in one continuous take'
const ORBITAL_SINGER_COMFY_PROMPT='filmed by a camera that is always gently moving.'
const LEGACY_BAND_CONTACT_PROMPT='The hands stay in real contact with the instrument for the whole shot.'
export const formerComfyPrompt=(prompt:string)=>[LONG_COMFY_PROMPT,ZOOM_COMFY_PROMPT,STILL_COMFY_PROMPT,ORBITAL_SINGER_COMFY_PROMPT,LEGACY_BAND_CONTACT_PROMPT].some(mark=>prompt.includes(mark))
/** O vídeo foi feito com o texto antigo desta mesma cena? Então a mudança é só do Atlas e não justifica pagar outra geração. */
export function sameSceneInFormerPrompt(p:PreviewProject,prompt:string,s:PreviewScene):boolean {
  if(prompt.includes(ORBITAL_SINGER_COMFY_PROMPT)||prompt.includes(LEGACY_BAND_CONTACT_PROMPT))return orbitalSceneDirections(p,s).some(text=>prompt.includes(text))
  if(prompt.includes(STILL_COMFY_PROMPT))return heldSceneDirections(p,s).some(text=>prompt.includes(text))
  if(prompt.includes(ZOOM_COMFY_PROMPT))return prompt.includes(formerSceneDirection(p,s))
  const motion=s.motion.map(m=>`${m.start.toFixed(2)}–${m.end.toFixed(2)}s: ${m.camera}; ${m.action}`).join('\n')
  return prompt.includes([s.videoPrompt.trim()||s.imagePrompt.trim()||s.title,motion].filter(Boolean).join('\n')+'\n'+LONG_COMFY_PROMPT)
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
/** Frase da tela de Vídeos quando a GPU já não tem trabalho; null enquanto houver lipsync por fazer. */
export function lipsyncDoneText(state:PreviewVideoProduction|null):string|null {
  const scenes=state?.scenes.filter(s=>s.status!=='skipped')??[]
  const lipsyncs=scenes.filter(s=>s.engine==='comfy')
  if(!state||state.batch?.engine==='comfy'||!lipsyncs.length||lipsyncs.some(s=>s.status!=='ready'))return null
  const gpu=state.comfyGpu
  const left=scenes.filter(s=>s.engine==='flow'&&s.status!=='ready').length
  return [
    gpu?.off?'Lipsyncs prontos, GPU desligada.':'Lipsyncs prontos.',
    gpu?.off?null:gpu?.message,
    left===0?null:left===1?'Falta só uma cena do Flow.':'Faltam só as cenas do Flow.',
  ].filter(Boolean).join(' ')
}
/** O ComfyUI desta revisão está ativamente rodando agora (sem encerrar nem pausar). */
export function isPreviewComfyRunning(state:PreviewVideoProduction|null,revision:number):boolean {
  return Boolean(
    state&&
    state.revision===revision&&
    state.status==='running'&&
    state.batch?.engine==='comfy'&&
    state.batch.id&&
    state.comfyProgress?.batchStatus==='running',
  )
}
/** Cena de LipSync elegível para voltar ao final da fila enquanto o ComfyUI ainda está rodando. */
export function canRequeueComfyScene(state:PreviewVideoProduction|null,revision:number,sceneId:string|null|undefined):boolean {
  if(!sceneId||!isPreviewComfyRunning(state,revision))return false
  if(state!.only&&!state!.only.includes(sceneId))return false
  const scene=state!.scenes.find(s=>s.sceneId===sceneId)
  return Boolean(scene&&scene.engine==='comfy'&&(scene.status==='ready'||scene.status==='failed'))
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
