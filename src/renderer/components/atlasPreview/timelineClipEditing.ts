import type { PreviewScene, SceneDraft } from '../../../shared/atlasPreview/contracts'
import { toSceneDraft } from '../../../shared/atlasPreview/contracts'

export type ClipEditKind='move'|'trim-start'|'trim-end'
export type ClipTiming={start:number;end:number}
export const CLIP_EDIT_MIN_DURATION=.05
export const CLIP_EDIT_THRESHOLD=4
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n))

/** Only edit the chosen scene. Gaps in its own lane are the available destinations. */
export function previewClipTiming(scene:PreviewScene,scenes:readonly PreviewScene[],duration:number,kind:ClipEditKind,delta:number):ClipTiming {
  const initial={start:scene.start,end:scene.end},length=scene.end-scene.start
  if(!Number.isFinite(delta)||length<CLIP_EDIT_MIN_DURATION)return initial
  const offset=Math.round(delta*100)/100
  if(!offset)return initial
  const others=scenes.filter(s=>s.id!==scene.id&&s.track===scene.track).sort((a,b)=>a.start-b.start)
  // Retain enough precision for the service's strict minimum-duration check.
  const minLength=Math.min(length,CLIP_EDIT_MIN_DURATION+1e-8)
  if(kind==='trim-start'){
    const left=Math.max(0,...others.filter(s=>s.end<=scene.start+.0001).map(s=>s.end))
    return {start:clamp(scene.start+offset,left,scene.end-minLength),end:scene.end}
  }
  if(kind==='trim-end'){
    const right=Math.min(duration,...others.filter(s=>s.start>=scene.end-.0001).map(s=>s.start))
    return {start:scene.start,end:clamp(scene.end+offset,scene.start+minLength,right)}
  }
  const desired=clamp(scene.start+offset,0,Math.max(0,duration-length))
  let best=scene.start,distance=Math.abs(best-desired),left=0
  // A clip can move across other clips to another free gap, without pushing or covering them.
  for(const next of [...others.map(s=>({start:s.start,end:s.end})),{start:duration,end:duration}]){
    const right=next.start-length
    if(right>=left-1e-8){const start=clamp(desired,left,Math.max(left,right)),d=Math.abs(start-desired);if(d<distance-1e-8){best=start;distance=d}}
    left=Math.max(left,next.end)
  }
  return Math.abs(best-scene.start)<1e-8?initial:{start:best,end:best+length}
}

export function clipTimingChanged(a:ClipTiming,b:ClipTiming){return Math.abs(a.start-b.start)>1e-7||Math.abs(a.end-b.end)>1e-7}

/** Images do not have a source-media trim. Preserve every movement instruction and
 * retime its relative seconds proportionally when the still's duration changes. */
export function sceneWithClipTiming(scene:PreviewScene,timing:ClipTiming):SceneDraft {
  const draft=toSceneDraft(scene),oldLength=scene.end-scene.start,newLength=timing.end-timing.start
  if(Math.abs(newLength-oldLength)>1e-7&&oldLength>0){
    const scale=newLength/oldLength
    draft.motion=draft.motion.map(m=>({...m,start:clamp(m.start*scale,0,newLength),end:clamp(m.end*scale,0,newLength)}))
  }
  return {...draft,...timing}
}
