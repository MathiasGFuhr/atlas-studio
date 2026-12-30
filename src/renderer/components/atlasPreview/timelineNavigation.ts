export const PREVIEW_TIMELINE_HEADER = 104
export const PREVIEW_PAN_THRESHOLD = 5

export type PreviewZoomLimits = { min: number; max: number }
type WheelInput = { deltaX: number; deltaY: number; deltaMode: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }
type WheelIntent = { kind:'zoom'|'horizontal'|'vertical'; delta:number }

const clamp = (v:number,min:number,max:number) => Math.max(min,Math.min(max,v))

/** Minimum zoom always displays the complete song, including long tracks. */
export function previewZoomLimits(viewportWidth:number,duration:number):PreviewZoomLimits {
  const min = Math.max(1,viewportWidth-PREVIEW_TIMELINE_HEADER)/Math.max(.05,duration)
  return {min,max:Math.max(100,min*4)}
}

export function previewTimelineWidth(viewportWidth:number,duration:number,zoom:number){
  return Math.max(1,viewportWidth-PREVIEW_TIMELINE_HEADER,duration*zoom)
}

export function clampPreviewZoom(zoom:number,limits:PreviewZoomLimits){
  return clamp(zoom,limits.min,limits.max)
}

export function previewZoomOffset(clientX:number,viewportLeft:number,viewportWidth:number){
  return clamp(clientX-viewportLeft-PREVIEW_TIMELINE_HEADER,0,Math.max(0,viewportWidth-PREVIEW_TIMELINE_HEADER))
}

export function previewZoomAnchor(scrollLeft:number,offset:number,oldWidth:number){
  return { fraction:clamp((scrollLeft+offset)/Math.max(1,oldWidth),0,1),offset }
}

export function previewZoomScroll(anchor:{fraction:number;offset:number},newWidth:number,viewportWidth:number){
  return clamp(anchor.fraction*newWidth-anchor.offset,0,Math.max(0,newWidth-Math.max(1,viewportWidth-PREVIEW_TIMELINE_HEADER)))
}

/** Same wheel convention as the main editor, but vertical motion may continue into the page. */
export function previewWheelIntent(e:WheelInput,clientWidth:number,clientHeight:number):WheelIntent {
  const horizontal=Math.abs(e.deltaX)>Math.abs(e.deltaY)
  const kind=e.ctrlKey||e.metaKey?'zoom':e.shiftKey||horizontal?'horizontal':'vertical'
  const raw=kind==='zoom'?e.deltaY:horizontal?e.deltaX:e.deltaY
  const unit=e.deltaMode===1?18:e.deltaMode===2?Math.max(1,kind==='horizontal'?clientWidth:clientHeight):1
  const amount=raw*unit
  return {kind,delta:amount===0?0:Math.sign(amount)*Math.max(1,Math.abs(amount))}
}

export function previewWheelZoom(current:number,delta:number,limits:PreviewZoomLimits){
  return clampPreviewZoom(current*Math.exp(-clamp(delta,-240,240)*.002),limits)
}

export function previewPanMoved(startX:number,startY:number,x:number,y:number){
  return Math.hypot(x-startX,y-startY)>=PREVIEW_PAN_THRESHOLD
}

export function previewPanScroll(initialLeft:number,startX:number,x:number,maxScroll:number){
  return clamp(initialLeft+startX-x,0,Math.max(0,maxScroll))
}

/** Consume vertical wheel motion only on vertically scrollable ancestors, never along time. */
export function scrollPreviewVertically(node:HTMLElement,delta:number){
  const doc=node.ownerDocument,view=doc.defaultView
  let remaining=delta
  for(let el:HTMLElement|null=node;el&&Math.abs(remaining)>=.5;el=el.parentElement){
    const overflow=view?.getComputedStyle(el).overflowY
    if(el!==doc.scrollingElement&&!['auto','scroll','overlay'].includes(overflow??''))continue
    const before=el.scrollTop
    el.scrollTop=clamp(before+remaining,0,Math.max(0,el.scrollHeight-el.clientHeight))
    remaining-=el.scrollTop-before
  }
}

/**
 * Bind at the scroll container rather than on clips: a click keeps the
 * existing scene/ruler behavior, while a true drag only moves the viewport.
 * Window listeners retain dragging outside the visible timeline.
 */
export function attachPreviewTimelineNavigation(node:HTMLElement,onZoom:(delta:number,offset:number)=>void){
  const view=node.ownerDocument.defaultView
  if(!view)return ()=>{}
  let drag:{id:number;x:number;y:number;left:number;moved:boolean}|null=null
  let suppressClick=false
  const finish=()=>{
    if(!drag)return
    const id=drag.id
    drag=null
    node.classList.remove('ap-timeline-panning')
    try{if(node.hasPointerCapture?.(id))node.releasePointerCapture(id)}catch{/* pointer may already be released */}
  }
  const onDown=(e:PointerEvent)=>{
    // Preserve keyboard and touch gestures, and the native scrollbars.
    if(drag)return
    suppressClick=false
    if(e.pointerType!=='mouse'||(e.button!==0&&e.button!==1))return
    const target=e.target as Element|null
    if(!target?.closest?.('.ap-track, .ap-ruler, .ap-master'))return
    // Left drag belongs to the clip editor and gap lane mover. Empty space, middle drag or Alt+drag pans.
    if(e.button===0&&!e.altKey&&target.closest('[data-preview-clip-id], [data-preview-gap-key]'))return
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:node.scrollLeft,moved:false}
    if(e.button===1)e.preventDefault() // Do not open Chromium's middle-button autoscroll.
  }
  const onMove=(e:PointerEvent)=>{
    if(!drag||e.pointerId!==drag.id)return
    if(e.buttons===0){finish();return}
    if(!drag.moved){
      if(!previewPanMoved(drag.x,drag.y,e.clientX,e.clientY))return
      drag.moved=true
      suppressClick=true
      node.classList.add('ap-timeline-panning')
      try{node.setPointerCapture?.(e.pointerId)}catch{/* window listener still owns the gesture */}
    }
    e.preventDefault()
    node.scrollLeft=previewPanScroll(drag.left,drag.x,e.clientX,node.scrollWidth-node.clientWidth)
  }
  const onUp=(e:PointerEvent)=>{if(drag&&e.pointerId===drag.id)finish()}
  const onCancel=(e:PointerEvent)=>{if(drag&&e.pointerId===drag.id)finish()}
  const onClick=(e:MouseEvent)=>{
    if(!suppressClick||e.detail===0)return
    suppressClick=false
    e.preventDefault()
    e.stopPropagation()
    e.stopImmediatePropagation()
  }
  const onAuxClick=(e:MouseEvent)=>{if(e.button===1&&((e.target as Element|null)?.closest?.('.ap-track, .ap-ruler, .ap-master')||suppressClick))e.preventDefault()}
  const onWheel=(e:WheelEvent)=>{
    e.preventDefault()
    if(drag?.moved||node.classList.contains('ap-timeline-editing'))return
    const intent=previewWheelIntent(e,node.clientWidth,node.clientHeight)
    if(!intent.delta)return
    if(intent.kind==='zoom'){
      const rect=node.getBoundingClientRect()
      onZoom(intent.delta,previewZoomOffset(e.clientX,rect.left+node.clientLeft,node.clientWidth))
    }else if(intent.kind==='horizontal'){
      node.scrollLeft=clamp(node.scrollLeft+intent.delta,0,Math.max(0,node.scrollWidth-node.clientWidth))
    }else scrollPreviewVertically(node,intent.delta)
  }
  node.addEventListener('pointerdown',onDown)
  node.addEventListener('click',onClick,true)
  node.addEventListener('auxclick',onAuxClick,true)
  node.addEventListener('lostpointercapture',onCancel)
  node.addEventListener('wheel',onWheel,{passive:false})
  view.addEventListener('pointermove',onMove,{passive:false})
  view.addEventListener('pointerup',onUp)
  view.addEventListener('pointercancel',onCancel)
  view.addEventListener('blur',finish)
  return ()=>{
    finish()
    node.removeEventListener('pointerdown',onDown)
    node.removeEventListener('click',onClick,true)
    node.removeEventListener('auxclick',onAuxClick,true)
    node.removeEventListener('lostpointercapture',onCancel)
    node.removeEventListener('wheel',onWheel)
    view.removeEventListener('pointermove',onMove)
    view.removeEventListener('pointerup',onUp)
    view.removeEventListener('pointercancel',onCancel)
    view.removeEventListener('blur',finish)
  }
}
