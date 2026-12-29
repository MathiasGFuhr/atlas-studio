import type { EditorTimeline, EditorWatermark } from './types'
import { EDITOR_DEFAULT_CLIP_ANIMATION } from './types'
import { timelineDuration, isPlaceholderClip, isEffectClip, isTextClip, EDITOR_PLACEHOLDER_ASSET_PREFIX } from './timelineOps'

export const SHORT_WATERMARK_OPACITY = 0.30
export const SHORT_WATERMARK_SCALE = 0.40
/** A marca com o nome do cantor é só texto e precisa de mais largura para ser lida no celular. */
export const SHORT_NAME_WATERMARK_SCALE = 0.62

/** A marca do clipe principal não é alterada; o Short utiliza uma só marca fixa, central. */
export function centerShortWatermark(timeline: EditorTimeline, replacement?: EditorWatermark, scale = SHORT_WATERMARK_SCALE): EditorTimeline {
  const mark = replacement ?? timeline.watermarks[0]
  if (!mark) return timeline
  return { ...timeline, watermarks: [{ ...mark, corner:'center', opacity:SHORT_WATERMARK_OPACITY, scale, margin:0, animation:{ ...EDITOR_DEFAULT_CLIP_ANIMATION } }] }
}

export type AutomaticCutFormat = '9:16' | '16:9'
export const AUTOMATIC_WIDESCREEN_FOLDER_NAME = 'Trechos 16x9'

export type AutomaticCutBounds = {
  minUsable: number
  minSec: number
  maxSec: number
  preferMin: number
  preferMax: number
  localTarget: number
  stepSec: number
}

export function automaticCutBounds(format: AutomaticCutFormat = '9:16'): AutomaticCutBounds {
  return format === '16:9'
    ? { minUsable: 45, minSec: 45, maxSec: 90, preferMin: 50, preferMax: 75, localTarget: 75, stepSec: 5 }
    : { minUsable: 12, minSec: 14, maxSec: 45, preferMin: 18, preferMax: 32, localTarget: 30, stepSec: 3 }
}

export type AutomaticShortRange = { start:number; end:number; score:number }
type Segment = { start:number; end:number }
function overlap(a:Segment,b:Segment) { return Math.max(0,Math.min(a.end,b.end)-Math.max(a.start,b.start)) }
function union(segments:Segment[]):Segment[] {
  const result:Segment[]=[]
  for(const segment of segments.sort((a,b)=>a.start-b.start)){
    const last=result.at(-1)
    if(last&&last.end>=segment.start)last.end=Math.max(last.end,segment.end)
    else result.push({...segment})
  }
  return result
}

function rangeCoverage(timeline:EditorTimeline) {
  const videoTracks=new Set(timeline.tracks.filter(t=>t.kind==='video'&&!t.hidden).map(t=>t.id))
  const placeholder = (c: EditorTimeline['clips'][number])=>isPlaceholderClip(c)||c.assetId.startsWith(EDITOR_PLACEHOLDER_ASSET_PREFIX)
  const unresolved=timeline.clips.filter(placeholder).map(c=>({start:c.start,end:c.start+Math.max(0,c.outPoint-c.inPoint)}))
  const visible=union(timeline.clips.filter(c=>videoTracks.has(c.trackId)&&!placeholder(c)&&!isEffectClip(c)&&!isTextClip(c)).map(c=>({start:c.start,end:c.start+Math.max(0,c.outPoint-c.inPoint)})).filter(c=>c.end>c.start))
  return {unresolved,visible}
}
/** O trecho escolhido pela IA segue a mesma exigência: imagem real em praticamente todo ele. */
export function isAutomaticShortRangeUsable(timeline:EditorTimeline,range:Segment,format:AutomaticCutFormat='9:16'):boolean {
  const {minUsable}=automaticCutBounds(format)
  if(!(range.end-range.start>=minUsable-0.1))return false
  const {unresolved,visible}=rangeCoverage(timeline)
  if(unresolved.some(u=>overlap(u,range)>0.001))return false
  return visible.reduce((n,s)=>n+overlap(s,range),0)/(range.end-range.start)>=0.98
}

/** Seleção determinística e sem sobreposição, espalhada pela música, com preferência por imagem real.
 *  A análise de áudio/música e a timeline existente são preservadas, sem nova transcrição.
 */
export function planAutomaticShorts(timeline:EditorTimeline,requested:2|3,format:AutomaticCutFormat='9:16'):AutomaticShortRange[] {
  const {minUsable,localTarget,stepSec}=automaticCutBounds(format)
  const total=timelineDuration(timeline)
  if(!Number.isFinite(total)||total<minUsable)return []
  const {unresolved,visible}=rangeCoverage(timeline)
  if(!visible.length)return []
  const count=Math.min(requested,Math.floor(total/minUsable))
  if(count<1)return []
  const length=Math.min(localTarget,Math.floor(total/count))
  const fps=Math.max(1,timeline.fps||30)
  const snap=(n:number)=>Math.round(n*fps)/fps
  const result:AutomaticShortRange[]=[]
  for(let i=0;i<count;i++){
    const lo=i*total/count, hi=(i+1)*total/count
    let best:AutomaticShortRange|undefined
    const lengths=new Set<number>([length,minUsable])
    for(let n=length-stepSec;n>=minUsable;n-=stepSec)lengths.add(n)
    const markers=(timeline.musicalCuts??[]).filter(m=>m.kind==='section'||m.kind==='vocal_entry')
    // Prefer a longer complete excerpt, but do not render unresolved or black sections just to reach the target length.
    for(const seconds of [...lengths].sort((a,b)=>b-a)){
      const maxStart=hi-seconds
      if(maxStart<lo-0.001)continue
      const starts=new Set([lo,maxStart,(lo+maxStart)/2])
      for(let start=lo;start<=maxStart;start+=1)starts.add(start)
      for(const segment of visible){if(segment.start>=lo&&segment.start<=maxStart)starts.add(segment.start)}
      for(const m of markers)if(m.timeSec>=lo&&m.timeSec<=maxStart)starts.add(m.timeSec)
      for(const raw of starts){
        const start=Math.max(lo,Math.min(maxStart,snap(raw))),end=Math.min(hi,start+seconds)
        if(end-start<minUsable-0.1||unresolved.some(u=>overlap(u,{start,end})>0.001))continue
        const coverage=visible.reduce((n,s)=>n+overlap(s,{start,end}),0)/(end-start)
        if(coverage<0.98)continue
        const edgePenalty=(start<2?0.03:0)+(end>total-2?0.03:0)
        const musicalBonus=markers.some(m=>Math.abs(m.timeSec-start)<=0.25)?0.02:0
        const score=coverage-edgePenalty+musicalBonus
        if(!best||score>best.score)best={start,end,score}
      }
      if(best)break
    }
    if(best)result.push(best)
  }
  return result
}
