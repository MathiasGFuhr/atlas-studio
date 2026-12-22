import { useLayoutEffect,useRef,useState,type RefObject } from 'react'
import type { PreviewProject,PreviewScene } from '../../../shared/atlasPreview/contracts'
import { PREVIEW_TIMELINE_HEADER } from './timelineNavigation'
import { CLIP_EDIT_THRESHOLD,clipTimingChanged,previewClipTiming,type ClipEditKind,type ClipTiming } from './timelineClipEditing'

export type ClipEditPreview={id:string;kind:ClipEditKind;timing:ClipTiming}
export type ClipEditCommit=(id:string,timing:ClipTiming,revision:number,kind:ClipEditKind)=>Promise<boolean>
export function canEditPreviewClip(s:PreviewScene,disabled:boolean){return !disabled&&!s.locked&&!['queued','running','uncertain'].includes(s.generation?.status??'')}

export function usePreviewClipEditing(nodeRef:RefObject<HTMLDivElement|null>,p:PreviewProject,disabled:boolean,onStart:()=>void,onCommit:ClipEditCommit){
  const [preview,setPreview]=useState<ClipEditPreview|null>(null)
  const latest=useRef({p,disabled,onStart,onCommit});latest.current={p,disabled,onStart,onCommit}
  useLayoutEffect(()=>{
    const node=nodeRef.current,view=node?.ownerDocument.defaultView
    if(!node||!view)return
    type Gesture={pointerId:number;scene:PreviewScene;revision:number;kind:ClipEditKind;button:HTMLElement;x:number;y:number;scroll:number;pixelsPerSecond:number;cursorX:number;moved:boolean;timing:ClipTiming}
    let g:Gesture|null=null,suppressClick=false,saving=false,frame=0,alive=true
    function clear(){
      if(!g)return
      const current=g;g=null
      if(frame)view!.cancelAnimationFrame(frame);frame=0
      node!.classList.remove('ap-timeline-editing')
      try{if(current.button.hasPointerCapture(current.pointerId))current.button.releasePointerCapture(current.pointerId)}catch{/* pointer already released */}
    }
    function cancel(){clear();if(!saving&&alive)setPreview(null)}
    function calculate(){
      if(!g)return
      const {p}=latest.current
      const delta=(g.cursorX-g.x+node!.scrollLeft-g.scroll)/g.pixelsPerSecond
      g.timing=previewClipTiming(g.scene,p.scenes,p.duration,g.kind,delta)
      setPreview({id:g.scene.id,kind:g.kind,timing:g.timing})
    }
    function edgeScroll(){
      if(!g?.moved){frame=0;return}
      const r=node!.getBoundingClientRect(),left=r.left+node!.clientLeft+PREVIEW_TIMELINE_HEADER,right=r.left+node!.clientLeft+node!.clientWidth
      const zone=36,maxSpeed=16
      const speed=g.cursorX<left+zone?-maxSpeed*Math.min(1,(left+zone-g.cursorX)/zone):g.cursorX>right-zone?maxSpeed*Math.min(1,(g.cursorX-right+zone)/zone):0
      if(speed){const before=node!.scrollLeft;node!.scrollLeft+=speed;if(before!==node!.scrollLeft)calculate()}
      frame=view!.requestAnimationFrame(edgeScroll)
    }
    const down=(e:PointerEvent)=>{
      suppressClick=false
      if(g||saving||e.button!==0||e.altKey||e.pointerType!=='mouse')return
      const target=e.target as Element|null,button=target?.closest<HTMLElement>('[data-preview-clip-id]')
      if(!button)return
      const {p,disabled}=latest.current,scene=p.scenes.find(s=>s.id===button.dataset.previewClipId)
      if(!scene||!canEditPreviewClip(scene,disabled))return
      const edge=target?.closest<HTMLElement>('[data-clip-edge]')?.dataset.clipEdge
      const lane=button.closest('.ap-track')?.getBoundingClientRect()
      if(!lane||lane.width<=0||p.duration<=0)return
      g={pointerId:e.pointerId,scene,revision:p.revision,kind:edge==='start'?'trim-start':edge==='end'?'trim-end':'move',button,x:e.clientX,y:e.clientY,scroll:node.scrollLeft,pixelsPerSecond:lane.width/p.duration,cursorX:e.clientX,moved:false,timing:{start:scene.start,end:scene.end}}
    }
    const move=(e:PointerEvent)=>{
      if(!g||e.pointerId!==g.pointerId)return
      if(e.buttons===0){cancel();return}
      if(latest.current.disabled||latest.current.p.revision!==g.revision){cancel();return}
      g.cursorX=e.clientX
      if(!g.moved){
        if(Math.hypot(e.clientX-g.x,e.clientY-g.y)<CLIP_EDIT_THRESHOLD)return
        g.moved=true;suppressClick=true;node.classList.add('ap-timeline-editing');latest.current.onStart()
        try{g.button.setPointerCapture(e.pointerId)}catch{/* window listeners still retain gesture */}
        frame=view.requestAnimationFrame(edgeScroll)
      }
      e.preventDefault();calculate()
    }
    const up=(e:PointerEvent)=>{
      if(!g||e.pointerId!==g.pointerId)return
      if(g.moved){g.cursorX=e.clientX;calculate()}
      const current=g;clear()
      if(!current.moved)return
      if(!clipTimingChanged(current.scene,current.timing)||latest.current.disabled||latest.current.p.revision!==current.revision){setPreview(null);return}
      saving=true
      // One revision-checked persistence call per completed gesture, never per mouse move.
      void Promise.resolve(latest.current.onCommit(current.scene.id,current.timing,current.revision,current.kind)).finally(()=>{saving=false;if(alive)setPreview(null)})
    }
    const pointerCancel=(e:PointerEvent)=>{if(g?.pointerId===e.pointerId)cancel()}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&g){e.preventDefault();cancel()}}
    const click=(e:MouseEvent)=>{if(suppressClick&&e.detail!==0){suppressClick=false;e.preventDefault();e.stopImmediatePropagation()}}
    node.addEventListener('pointerdown',down)
    node.addEventListener('click',click,true)
    node.addEventListener('lostpointercapture',pointerCancel)
    view.addEventListener('pointermove',move,{passive:false})
    view.addEventListener('pointerup',up)
    view.addEventListener('pointercancel',pointerCancel)
    view.addEventListener('keydown',key)
    view.addEventListener('blur',cancel)
    return ()=>{alive=false;clear();node.removeEventListener('pointerdown',down);node.removeEventListener('click',click,true);node.removeEventListener('lostpointercapture',pointerCancel);view.removeEventListener('pointermove',move);view.removeEventListener('pointerup',up);view.removeEventListener('pointercancel',pointerCancel);view.removeEventListener('keydown',key);view.removeEventListener('blur',cancel)}
  },[nodeRef])
  return preview
}
