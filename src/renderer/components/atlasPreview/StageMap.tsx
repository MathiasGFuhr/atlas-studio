import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { Lock, Video } from 'lucide-react'
import type { StageLayout, Vec3 } from '../../../shared/atlasPreview/contracts'
import { labelAttachment, mapExtent, mapLabels, separateProps, stageMapItems, type StageMapItem } from './stageMapPresentation'

type Props = {
  layout: StageLayout; selected: string; view: string; busy: boolean;
  savedLockedIds: ReadonlySet<string>; onSelect: (id:string)=>void; onMove: (id:string,position:Vec3)=>void
}
type Drag = { id:string; pointerId:number; start:DOMPoint; original:Vec3; scale:number; extent:number }
const tone = (color:string):CSSProperties => ({'--ap-marker-color':color} as CSSProperties)

export function StageMap({layout,selected,view,busy,savedLockedIds,onSelect,onMove}:Props){
  const host=useRef<HTMLDivElement>(null),svg=useRef<SVGSVGElement>(null)
  const drag=useRef<Drag|null>(null)
  const [dragging,setDragging]=useState(false),[showNames,setShowNames]=useState(true)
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
  const scale=Math.max(.1,Math.min(width-38,height-58)/(2*extent))
  const xy=(p:Vec3)=>({x:center.x+p.x*scale,y:center.y-p.y*scale})
  const gridStep=scale*Math.max(1,Math.ceil(12/scale))
  const items=stageMapItems(layout)
  const anchors=separateProps(items.map(item=>({item,point:xy(item.position)})),dragging?drag.current?.id??null:null)
  const labels=showNames?mapLabels(anchors,width,height,selected):[]
  const isLocked=(item:StageMapItem)=>item.locked||savedLockedIds.has(item.id)
  const screenPoint=(e:PointerEvent<SVGElement>)=>{
    const matrix=svg.current?.getScreenCTM()
    return matrix?new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()):null
  }
  function begin(e:PointerEvent<SVGGElement>,item:StageMapItem){
    if(e.button!==0)return
    e.preventDefault();e.stopPropagation();onSelect(item.id)
    if(busy||isLocked(item))return
    const start=screenPoint(e)
    if(!start)return
    drag.current={id:item.id,pointerId:e.pointerId,start,original:item.position,scale,extent}
    svg.current?.setPointerCapture(e.pointerId);setDragging(true)
  }
  function move(e:PointerEvent<SVGSVGElement>){
    const d=drag.current
    if(!d||e.pointerId!==d.pointerId||busy||savedLockedIds.has(d.id))return
    const item=items.find(i=>i.id===d.id),point=screenPoint(e)
    if(!item||item.locked||!point)return
    const round=(v:number)=>Math.max(-100,Math.min(100,Math.round(v*10)/10))
    const position={x:round(d.original.x+(point.x-d.start.x)/d.scale),y:round(d.original.y-(point.y-d.start.y)/d.scale),z:d.original.z}
    if(position.x!==item.position.x||position.y!==item.position.y)onMove(item.id,position)
  }
  function end(e:PointerEvent<SVGSVGElement>){
    if(drag.current?.pointerId!==e.pointerId)return
    drag.current=null;setDragging(false)
    if(svg.current?.hasPointerCapture(e.pointerId))svg.current.releasePointerCapture(e.pointerId)
  }

  const roster=(group:StageMapItem[])=>group.map(item=><button key={item.id} type="button"
    className={'ap-roster-item'+(selected===item.id?' ap-roster-selected':'')} style={tone(item.color)}
    aria-pressed={selected===item.id} title={item.name} onClick={()=>onSelect(item.id)}>
    <span className="ap-roster-code">{item.code}</span>
    <span className="ap-roster-info"><strong>{item.kind==='camera'?item.name:item.label}</strong><span>{item.detail}</span></span>
    {isLocked(item)&&<Lock size={14} aria-label="Travado" className="ap-roster-lock"/>}
  </button>)

  return <>
    <div className="ap-map-options">
      <div className="ap-map-legend"><span><i style={{background:'#62dca0'}}/> Cantores</span><span><i style={{background:'#8fc0ff'}}/> Banda</span><span><Video size={14} color="#9de0e3"/> Câmeras</span></div>
      <label className="ap-check"><input type="checkbox" checked={showNames} onChange={e=>setShowNames(e.target.checked)}/> Mostrar nomes</label>
    </div>
    <div className="ap-map-frame" ref={host} data-dragging={dragging}>
      <svg ref={svg} viewBox={`0 0 ${width} ${height}`} className="ap-map" onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} aria-label="Planta superior do palco">
        <defs><pattern id={gridId} width={gridStep} height={gridStep} patternUnits="userSpaceOnUse" x={center.x} y={center.y}><path d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`} fill="none" stroke="#8290a321" strokeWidth="1"/></pattern></defs>
        <rect width={width} height={height} fill="#121820"/><rect width={width} height={height} fill={`url(#${gridId})`}/>
        <rect x={center.x-layout.width*scale/2} y={center.y-layout.depth*scale/2} width={layout.width*scale} height={layout.depth*scale} rx="7" stroke="#62778d" fill="#8d9eae0d" strokeWidth="1.2"/>
        <text x={center.x} y="19" textAnchor="middle" className="ap-map-axis">FUNDO DO PALCO</text>
        <text x={center.x} y={height-12} textAnchor="middle" className="ap-map-axis">FRENTE / PLATEIA</text>
        {layout.cameras.map(c=>{const p=xy(c.position),t=xy(c.target),active=c.id===view;return <g key={c.id} pointerEvents="none">
          <line x1={p.x} y1={p.y} x2={t.x} y2={t.y} stroke={active?'#9de0e3':'#8290a340'} strokeDasharray="5 5" strokeWidth={active?1.6:1}/>
          {active&&<><circle cx={t.x} cy={t.y} r="5" fill="#121820" stroke="#9de0e3"/><path d={`M${t.x-3} ${t.y}h6 M${t.x} ${t.y-3}v6`} stroke="#9de0e3"/></>}
        </g>})}
        {labels.map(l=>{const p=labelAttachment(l);return <line key={l.anchor.item.id} x1={l.anchor.point.x} y1={l.anchor.point.y} x2={p.x} y2={p.y} stroke={l.anchor.item.id===selected?'#ff9479':'#70869a'} strokeWidth="1.2" pointerEvents="none"/>})}
        {[...anchors].sort((a,b)=>Number(a.item.id===selected)-Number(b.item.id===selected)).map(({item,point})=>{
          const active=item.id===selected,camera=item.kind==='camera'
          return <g key={item.id} transform={`translate(${point.x} ${point.y})`} className="ap-map-marker"
            role="button" tabIndex={0} aria-label={item.name} aria-pressed={active}
            onPointerDown={e=>begin(e,item)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(item.id)}}}
            style={{cursor:busy||isLocked(item)?'pointer':'grab'}}>
            <title>{item.name}{isLocked(item)?' (travado)':''}</title>
            {active&&<circle r="19" fill="none" stroke="#ff9479" strokeWidth="2"/>}
            {camera?<rect x="-16" y="-12.5" width="32" height="25" rx="6" fill="#182f37" stroke={item.color} strokeWidth="1.7"/>:
              <circle r="14.5" fill="#18212b" stroke={item.color} strokeWidth="1.8"/>}
            {!camera&&item.rotation!==undefined&&<path d="M-4 -15 L0 -20 L4 -15" fill={item.color} transform={`rotate(${item.rotation})`} pointerEvents="none"/>}
            <text textAnchor="middle" dominantBaseline="central" className="ap-map-code" fill={item.color} pointerEvents="none">{item.code}</text>
            {isLocked(item)&&<g transform="translate(11 -12)" pointerEvents="none"><circle r="7" fill="#111820" stroke={item.color}/><path d="M-2 -1v-2a2 2 0 0 1 4 0v2 M-3 -1h6v5h-6z" fill="#111820" stroke={item.color} strokeWidth="1"/></g>}
          </g>
        })}
      </svg>
      {labels.map(l=><button key={l.anchor.item.id} type="button" className={'ap-map-label'+(selected===l.anchor.item.id?' ap-map-label-selected':'')}
        style={{...tone(l.anchor.item.color),left:l.x,top:l.y,width:l.width,height:l.height}} title={l.anchor.item.name} aria-label={l.anchor.item.name} aria-pressed={selected===l.anchor.item.id} onClick={()=>onSelect(l.anchor.item.id)}>
        {l.anchor.item.label}
      </button>)}
    </div>
    <div className="ap-map-roster">
      <section aria-label="Elementos do palco"><h3>Elementos do palco</h3><div className="ap-roster-list">{roster(items.filter(i=>i.kind!=='camera'))}</div></section>
      <section aria-label="Câmeras"><h3>Câmeras</h3><div className="ap-roster-list">{roster(items.filter(i=>i.kind==='camera'))}</div></section>
    </div>
  </>
}
