import { useCallback,useLayoutEffect,useRef,useState } from 'react'
import { attachPreviewTimelineNavigation,clampPreviewZoom,PREVIEW_TIMELINE_HEADER,previewTimelineWidth,previewWheelZoom,previewZoomAnchor,previewZoomLimits,previewZoomScroll } from './timelineNavigation'

export function usePreviewTimelineNavigation(duration:number){
  const scrollerRef=useRef<HTMLDivElement>(null)
  const [viewportWidth,setViewportWidth]=useState(724)
  const [zoom,setZoom]=useState(24)
  const limits=previewZoomLimits(viewportWidth,duration)
  const effectiveZoom=clampPreviewZoom(zoom,limits)
  const width=previewTimelineWidth(viewportWidth,duration,effectiveZoom)
  const metrics=useRef({zoom:effectiveZoom,limits,width})
  metrics.current={zoom:effectiveZoom,limits,width}
  const anchor=useRef<{fraction:number;offset:number;zoom:number}|null>(null)
  const changeZoom=useCallback((next:number|((z:number)=>number),offset?:number)=>{
    const node=scrollerRef.current
    if(!node)return
    const m=metrics.current
    const previous=anchor.current?.zoom??m.zoom
    const value=clampPreviewZoom(typeof next==='function'?next(previous):next,m.limits)
    if(value===previous)return
    const location=offset??Math.max(0,node.clientWidth-PREVIEW_TIMELINE_HEADER)/2
    anchor.current={...previewZoomAnchor(node.scrollLeft,location,m.width),zoom:value}
    setZoom(value)
  },[])
  useLayoutEffect(()=>{
    const node=scrollerRef.current
    if(!node)return
    const measure=()=>{if(node.clientWidth>PREVIEW_TIMELINE_HEADER)setViewportWidth(node.clientWidth)}
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(node)
    const cleanup=attachPreviewTimelineNavigation(node,(delta,offset)=>changeZoom(z=>previewWheelZoom(z,delta,metrics.current.limits),offset))
    return ()=>{observer.disconnect();cleanup()}
  },[changeZoom])
  useLayoutEffect(()=>{
    const node=scrollerRef.current,position=anchor.current
    if(node&&position){
      node.scrollLeft=previewZoomScroll(position,width,node.clientWidth)
      anchor.current=null
    }
    if(zoom!==effectiveZoom)setZoom(effectiveZoom)
  },[width,zoom,effectiveZoom,viewportWidth])
  const fit=useCallback(()=>{
    changeZoom(metrics.current.limits.min)
    if(scrollerRef.current)scrollerRef.current.scrollLeft=0
    // Fit's anchor is deliberately the start of the full song.
    if(anchor.current){anchor.current.fraction=0;anchor.current.offset=0}
  },[changeZoom])
  return {scrollerRef,zoom:effectiveZoom,limits,width,changeZoom,fit}
}
