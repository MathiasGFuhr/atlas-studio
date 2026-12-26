import type { StageEntity, StageLayout, Vec3 } from '../../../shared/atlasPreview/contracts'
import { lensMm } from '../../../shared/atlasPreview/cameraRig'
import { stageColor } from '../../../shared/atlasPreview/stageGeometry'

export type StageMapItem = {
  id: string; code: string; name: string; label: string; detail: string;
  kind: StageEntity['kind'] | 'camera'; color: string; position: Vec3;
  locked: boolean; rotation?: number
}
type Point = { x: number; y: number }
export type MapRect = Point & { width: number; height: number }
export type MapAnchor = { item: StageMapItem; point: Point }
export type MapLabel = MapRect & { anchor: MapAnchor }

const names = { singer:'Cantor', musician:'Músico', instrument:'Instrumento', prop:'Objeto', audience:'Plateia' } as const
const prefixes = { singer:'V', musician:'M', instrument:'I', prop:'O', audience:'P' } as const
export function stageMapItems(layout: StageLayout): StageMapItem[] {
  const counts = { singer:0, musician:0, instrument:0, prop:0, audience:0 }
  const entities = layout.entities.map(e => {
    const [name,...description] = e.name.split(' · ')
    return {
      id:e.id, code:prefixes[e.kind]+(++counts[e.kind]), name:e.name,
      label:name.trim() || names[e.kind],
      detail:description.join(' · ').trim() || names[e.kind],
      kind:e.kind, color:stageColor[e.kind], position:e.position, locked:e.locked, rotation:e.rotation,
    }
  })
  return [...entities,...layout.cameras.map((c,i) => ({
    id:c.id, code:'C'+(i+1), name:c.name, label:c.name.replace(/^CAM\s*\d+\s*·\s*/i,'').trim() || 'Câmera',
    detail:`Lente de ${lensMm(c.fov)} mm`, kind:'camera' as const, color:'#9de0e3', position:c.position, locked:c.locked,
  }))]
}

export function mapExtent(layout: StageLayout) {
  const positions = [...layout.entities.map(e=>e.position), ...layout.cameras.flatMap(c=>[c.position,c.target])]
  return Math.max(10,layout.width/2+2,layout.depth/2+2,...positions.flatMap(p=>[Math.abs(p.x)+2,Math.abs(p.y)+2]))
}

/** O microfone fica a centímetros do cantor: no desenho ele desce um pouco para não cobrir quem canta. */
export function separateProps(anchors: MapAnchor[], draggingId: string | null): MapAnchor[] {
  const singers = anchors.filter(a=>a.item.kind==='singer')
  return anchors.map(a=>{
    if(a.item.kind!=='prop'||a.item.id===draggingId)return a
    const owner=singers.find(s=>Math.hypot(s.point.x-a.point.x,s.point.y-a.point.y)<32)
    return owner?{...a,point:{x:owner.point.x,y:owner.point.y+34}}:a
  })
}

/** UI labels only. Anchors remain at the real world coordinates. */
export function mapLabels(anchors: MapAnchor[], width: number, height: number, selected: string): MapLabel[] {
  const markerGap = 19, labelHeight = 28, padding = 8, edgeY = 29, gap = 5
  const occupied: MapRect[] = anchors.map(({point})=>({x:point.x-markerGap,y:point.y-markerGap,width:markerGap*2,height:markerGap*2}))
  const labels: MapLabel[] = []
  const overlaps = (a: MapRect,b: MapRect) =>
    a.x < b.x+b.width+gap && a.x+a.width+gap > b.x && a.y < b.y+b.height+gap && a.y+a.height+gap > b.y
  const inside = (r: MapRect) => r.x>=padding && r.y>=edgeY && r.x+r.width<=width-padding && r.y+r.height<=height-edgeY
  const priority = (a: MapAnchor) => a.item.id===selected?-2:a.item.kind==='singer'?-1:a.item.kind==='camera'?1:0
  for(const anchor of [...anchors].sort((a,b)=>priority(a)-priority(b))){
    const {point,item}=anchor
    // Fixed CSS pixel width; the HTML label uses ellipsis rather than shrinking type.
    const w=Math.min(166,Math.max(64,Math.ceil(Array.from(item.label).length*8+22)))
    if(point.x<0||point.x>width||point.y<0||point.y>height)continue
    const candidates:MapRect[]=[]
    const offer=(x:number,y:number)=>candidates.push({x,y,width:w,height:labelHeight})
    for(const distance of [25,40,57,76,100]){
      const right=point.x+distance, left=point.x-distance-w
      const top=point.y-distance-labelHeight, bottom=point.y+distance
      offer(right,point.y-labelHeight/2);offer(left,point.y-labelHeight/2)
      offer(point.x-w/2,bottom);offer(point.x-w/2,top)
      offer(right,top);offer(left,top);offer(right,bottom);offer(left,bottom)
    }
    const free=(r:MapRect)=>inside(r)&&!occupied.some(o=>overlaps(r,o))
    let best=candidates.find(free)
    if(!best&&item.id===selected){
      // In a narrow map the selected name can use any free area, with a leader line.
      let nearest=Infinity
      for(let y=edgeY;y+labelHeight<=height-edgeY;y+=8)for(let x=padding;x+w<=width-padding;x+=8){
        const r={x,y,width:w,height:labelHeight}
        const distance=Math.hypot(x+w/2-point.x,y+labelHeight/2-point.y)
        if(distance<nearest&&free(r)){best=r;nearest=distance}
      }
    }
    if(best){occupied.push(best);labels.push({...best,anchor})}
    // Dense maps retain every marker in the accessible item list, even when a callout won't fit.
  }
  return labels
}

export function labelAttachment(label:MapLabel):Point {
  return {
    x:Math.min(label.x+label.width,Math.max(label.x,label.anchor.point.x)),
    y:Math.min(label.y+label.height,Math.max(label.y,label.anchor.point.y)),
  }
}
