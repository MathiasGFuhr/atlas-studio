import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { StageCamera, StageLayout, Vec3 } from '../../../shared/atlasPreview/contracts'
import { labelAttachment, mapExtent, mapLabels, separateProps, stageMapItems, type StageMapItem } from './stageMapPresentation'
import { horizontalFov } from '../../../shared/atlasPreview/cameraRig'
import { instrumentOf } from '../../../shared/atlasPreview/instruments'

type Props = {
  layout: StageLayout; selected: string; view: string; busy: boolean;
  savedLockedIds: ReadonlySet<string>; onSelect: (id:string)=>void; onMove: (id:string,position:Vec3,part:'position'|'target')=>void
}
type Drag = { id:string; part:'position'|'target'; pointerId:number; start:DOMPoint; original:Vec3; scale:number; extent:number }
const bound=(v:number)=>Math.max(-100,Math.min(100,Math.round(v*10)/10))

export function StageMap({layout,selected,view,busy,savedLockedIds,onSelect,onMove}:Props){
  const host=useRef<HTMLDivElement>(null),svg=useRef<SVGSVGElement>(null)
  const drag=useRef<Drag|null>(null)
  const [dragging,setDragging]=useState(false)
  const [viewport,setViewport]=useState({width:680,height:604})
  const gridId=useId()
  useLayoutEffect(()=>{
    const element=host.current
    if(!element)return
    const resize=()=>{
      const {width,height}=element.getBoundingClientRect()
      if(width>0&&height>0)setViewport(old=>old.width===width&&old.height===height?old:{width,height})
    }
    resize()
    const observer=new ResizeObserver(resize)
    observer.observe(element)
    return()=>observer.disconnect()
  },[])

  const {width,height}=viewport
  const extent=drag.current?.extent??mapExtent(layout)
  const center={x:width/2,y:height/2}
  const scale=Math.max(.1,Math.min(width-38,height-46)/(2*extent))
  const xy=(p:Vec3)=>({x:center.x+p.x*scale,y:center.y-p.y*scale})
  const gridStep=scale*Math.max(1,Math.ceil(12/scale))
  const items=stageMapItems(layout)
  const anchors=separateProps(items.map(item=>({item,point:xy(item.position)})),dragging&&drag.current?.part==='position'?drag.current.id:null)
  const labels=mapLabels(anchors,width,height,selected)
  const isLocked=(item:StageMapItem)=>item.locked||savedLockedIds.has(item.id)
  const screenPoint=(e:PointerEvent<SVGElement>)=>{
    const matrix=svg.current?.getScreenCTM()
    return matrix?new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()):null
  }
  const begin=(e:PointerEvent<SVGGElement>,item:StageMapItem)=>beginAt(e,item.id,item.position,'position',!busy&&!isLocked(item))
  function beginAt(e:PointerEvent<SVGGElement>,id:string,original:Vec3,part:Drag['part'],movable:boolean){
    if(e.button!==0)return
    e.preventDefault();e.stopPropagation();onSelect(id)
    if(!movable)return
    const start=screenPoint(e)
    if(!start)return
    drag.current={id,part,pointerId:e.pointerId,start,original,scale,extent}
    svg.current?.setPointerCapture(e.pointerId);setDragging(true)
  }
  function move(e:PointerEvent<SVGSVGElement>){
    const d=drag.current
    if(!d||e.pointerId!==d.pointerId||busy||savedLockedIds.has(d.id))return
    const item=items.find(i=>i.id===d.id),point=screenPoint(e)
    if(!item||item.locked||!point)return
    const position={x:bound(d.original.x+(point.x-d.start.x)/d.scale),y:bound(d.original.y-(point.y-d.start.y)/d.scale),z:d.original.z}
    onMove(item.id,position,d.part)
  }
  function end(e:PointerEvent<SVGSVGElement>){
    if(drag.current?.pointerId!==e.pointerId)return
    drag.current=null;setDragging(false)
    if(svg.current?.hasPointerCapture(e.pointerId))svg.current.releasePointerCapture(e.pointerId)
  }

  const seen=layout.cameras.find(c=>c.id===view)
  /** Triângulo do que a câmera enxerga, com a abertura real da lente. */
  function cone(c:StageCamera,reach:number){
    const p=xy(c.position),t=xy(c.target),way=Math.atan2(t.y-p.y,t.x-p.x),half=horizontalFov(c.fov)*Math.PI/360,edge=Math.min(reach/Math.max(.2,Math.cos(Math.min(half,1.3))),reach*2.5)
    return `M${p.x} ${p.y}L${p.x+Math.cos(way-half)*edge} ${p.y+Math.sin(way-half)*edge}L${p.x+Math.cos(way+half)*edge} ${p.y+Math.sin(way+half)*edge}Z`
  }
  const free=(c:StageCamera)=>!busy&&!c.locked&&!savedLockedIds.has(c.id)
  function nudge(e:KeyboardEvent<SVGGElement>,item:StageMapItem){
    if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(item.id);return}
    const way=({ArrowLeft:[-.1,0],ArrowRight:[.1,0],ArrowUp:[0,.1],ArrowDown:[0,-.1]} as Record<string,[number,number]>)[e.key]
    if(!way||busy||isLocked(item))return
    e.preventDefault();onSelect(item.id)
    onMove(item.id,{x:bound(item.position.x+way[0]),y:bound(item.position.y+way[1]),z:item.position.z},'position')
  }
  return <div className="ap-map-frame" ref={host} data-dragging={dragging}>
      <svg ref={svg} viewBox={`0 0 ${width} ${height}`} className="ap-map" onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} aria-label="Palco visto de cima. Arraste pessoas e câmeras.">
        <defs>
          <pattern id={gridId} width={gridStep} height={gridStep} patternUnits="userSpaceOnUse" x={center.x} y={center.y}><path d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`} fill="none" stroke="#ffe2c80f"/></pattern>
          <linearGradient id={gridId+'deck'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4a3022"/><stop offset="1" stopColor="#2b1d16"/></linearGradient>
          <radialGradient id={gridId+'cone'} gradientUnits="userSpaceOnUse" cx={seen?xy(seen.position).x:0} cy={seen?xy(seen.position).y:0} r={scale*12}><stop offset="0" stopColor="#ffd9b8" stopOpacity=".5"/><stop offset="1" stopColor="#ffd9b8" stopOpacity="0"/></radialGradient>
          <clipPath id={gridId+'edge'}><rect width={width} height={height}/></clipPath>
        </defs>
        <rect x={center.x-layout.width*scale/2} y={center.y-layout.depth*scale/2} width={layout.width*scale} height={layout.depth*scale} rx="3" fill={`url(#${gridId}deck)`}/>
        <rect x={center.x-layout.width*scale/2} y={center.y-layout.depth*scale/2} width={layout.width*scale} height={layout.depth*scale} rx="3" fill={`url(#${gridId})`} stroke="#8a6a55" strokeOpacity=".5"/>
        <path d={`M${center.x-layout.width*scale/2} ${center.y-layout.depth*scale/2}h${layout.width*scale}`} stroke="#7c2f26" strokeWidth="5" strokeLinecap="round"/>
        <text x={center.x} y="17" textAnchor="middle" className="ap-map-axis">Fundo do palco</text>
        <text x={center.x} y={height-9} textAnchor="middle" className="ap-map-axis">Plateia</text>
        <g clipPath={`url(#${gridId}edge)`} pointerEvents="none">
          {layout.cameras.filter(c=>c.id!==view).map(c=><path key={c.id} d={cone(c,scale*1.3)} fill="#ffd9b8" fillOpacity=".09"/>)}
          {seen&&<path d={cone(seen,scale*12)} fill={`url(#${gridId}cone)`}/>}
        </g>
        {seen&&selected===seen.id&&(()=>{const p=xy(seen.position),t=xy(seen.target);return <g>
          <line x1={p.x} y1={p.y} x2={t.x} y2={t.y} stroke="#ffd9b8" strokeOpacity=".6" strokeDasharray="3 5" pointerEvents="none"/>
          <g transform={`translate(${t.x} ${t.y})`} className="ap-map-target" style={{cursor:free(seen)?'move':'default'}} onPointerDown={e=>beginAt(e,seen.id,seen.target,'target',free(seen))}><title>Para onde a câmera olha. Arraste para mudar.</title><circle r="13" fill="transparent"/><circle r="7" fill="none" stroke="#fff3e8" strokeWidth="1.5"/><path d="M-11 0h7M4 0h7M0 -11v7M0 4v7" stroke="#fff3e8" strokeWidth="1.5"/></g>
        </g>})()}
        {labels.map(l=>{const p=labelAttachment(l);return <line key={l.anchor.item.id} x1={l.anchor.point.x} y1={l.anchor.point.y} x2={p.x} y2={p.y} stroke={l.anchor.item.id===selected?'#ff7352':'#ffffff2e'} pointerEvents="none"/>})}
        {[...anchors].sort((a,b)=>Number(a.item.id===selected)-Number(b.item.id===selected)).map(({item,point})=>{
          const active=item.id===selected,lens=layout.cameras.find(c=>c.id===item.id)
          const turn=lens?Math.atan2(lens.target.x-lens.position.x,lens.target.y-lens.position.y)*180/Math.PI:item.rotation??0
          return <g key={item.id} transform={`translate(${point.x} ${point.y})`} className="ap-map-marker"
            role="button" tabIndex={0} aria-label={item.name} aria-pressed={active}
            onPointerDown={e=>begin(e,item)} onKeyDown={e=>nudge(e,item)}
            style={{cursor:busy||isLocked(item)?'pointer':'grab'}}>
            <title>{item.name}{isLocked(item)?' (travado)':''}</title>
            <circle r="18" fill={active?'#ff5a3626':'transparent'} stroke={active?'#ff7352':'none'} strokeWidth="1.8"/>
            <g transform={`rotate(${turn})`} pointerEvents="none"><Figure item={item}/></g>
            {lens&&<text textAnchor="middle" dominantBaseline="central" y="2" className="ap-map-code" fill="#1c0f0a" pointerEvents="none">{item.code.slice(1)}</text>}
            {isLocked(item)&&<g transform="translate(12 -12)" pointerEvents="none"><circle r="7" fill="#191616" stroke="#bdb2ad"/><path d="M-2 -1v-1.5a2 2 0 0 1 4 0v1.5M-3 -1h6v4.5h-6z" fill="#191616" stroke="#faf6f4"/></g>}
          </g>
        })}
      </svg>
      {labels.map(l=><button key={l.anchor.item.id} type="button" className={'ap-map-label'+(selected===l.anchor.item.id?' ap-map-label-selected':'')}
        style={{left:l.x,top:l.y,width:l.width,height:l.height}} title={l.anchor.item.name} aria-label={l.anchor.item.name} aria-pressed={selected===l.anchor.item.id} onClick={()=>onSelect(l.anchor.item.id)}>
        {l.anchor.item.label}
      </button>)}
    </div>
}

/** Desenho visto de cima, olhando para o alto da tela. */
function Figure({item}:{item:StageMapItem}){
  if(item.kind==='camera')return <><path d="M-4 -9L-6.5 -16H6.5L4 -9Z" fill="#8d8078"/><rect x="-8.5" y="-9.5" width="17" height="21" rx="3" fill="#ffe3cc"/><rect x="8.5" y="-5" width="3.5" height="8" rx="1" fill="#b7a596"/></>
  if(item.kind==='prop')return /micro/i.test(item.name)?<><circle r="6" fill="#0f0d0d" stroke="#bdb2ad"/><circle cy="-2" r="2.6" fill="#e9e4e0"/></>:<rect x="-8" y="-6" width="16" height="12" rx="2" fill="#7a5a44" stroke="#c7a78f"/>
  if(item.kind==='audience')return <>{[[-10,3],[-3.5,5],[3.5,3],[10,5],[-7,-5],[0,-4],[7,-6]].map(([x,y])=><circle key={x} cx={x} cy={y} r="3.6" fill={item.color} stroke="#0f0d0d"/>)}</>
  const tool=instrumentOf(item.name)
  return <>
    <ellipse rx="12.5" ry="6.2" cy="1" fill={item.color} stroke="#0f0d0d"/>
    {tool==='drums'||tool==='percussion'?<><circle cx="-7" cy="-10" r="4.6" fill="#f1ebdf" stroke="#7c2f26" strokeWidth="1.5"/><circle cx="6" cy="-10.5" r="5.4" fill="#f1ebdf" stroke="#7c2f26" strokeWidth="1.5"/></>
      :tool==='keys'?<rect x="-14" y="-13" width="28" height="6" rx="1" fill="#f1ebdf" stroke="#0f0d0d"/>
      :tool==='accordion'?<rect x="-8" y="-11" width="16" height="6" rx="1.5" fill="#a03428" stroke="#0f0d0d"/>
      :tool==='guitar'||tool==='electric'?<><path d="M2 -7L-15 -9" stroke="#8a5a34" strokeWidth="2.4"/><ellipse cx="4" cy="-7" rx="6" ry="2.8" fill="#d08a3e" stroke="#0f0d0d"/></>
      :item.kind==='instrument'?<rect x="-6" y="-9" width="12" height="7" rx="2" fill="#d08a3e"/>:null}
    <circle r="5.4" fill="#2a1b13" stroke="#e2b795" strokeWidth="1.4"/><path d="M-2 -5.4L0 -8L2 -5.4Z" fill="#e2b795"/>
  </>
}
