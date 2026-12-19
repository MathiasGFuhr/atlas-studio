import type { NeuralGraphSnapshot } from '../../../shared/neural/contracts'
export interface GraphPoint {x:number;y:number;r:number}
export const GRAPH_WIDTH=1000, GRAPH_HEIGHT=620
export function layoutNeuralGraph(graph:NeuralGraphSnapshot):Map<string,GraphPoint> {
  const result=new Map<string,GraphPoint>()
  const cx=GRAPH_WIDTH/2, cy=GRAPH_HEIGHT/2
  result.set('root',{x:cx,y:cy,r:20})
  const hubs=graph.nodes.filter(n=>['user','artist','project'].includes(n.kind))
  const rx=hubs.length===1?0:hubs.length<=3?250:365, ry=hubs.length===1?0:hubs.length<=3?165:222
  hubs.forEach((hub,index)=>{
    const angle=-Math.PI/2+2*Math.PI*index/Math.max(1,hubs.length)
    const x=cx+Math.cos(angle)*rx,y=cy+Math.sin(angle)*ry-(hubs.length===1?90:0)
    result.set(hub.id,{x,y,r:12})
    const children=graph.edges.filter(e=>e.kind==='scope'&&e.from===hub.id)
    children.forEach((edge,i)=>{
      const ring=Math.floor(i/10)
      const radius=hubs.length===1?75+ring*35:47+ring*32
      const theta=2*Math.PI*(i%10)/Math.min(10,children.length-ring*10)+angle
      result.set(edge.to,{x:Math.max(14,Math.min(GRAPH_WIDTH-14,x+Math.cos(theta)*radius)),y:Math.max(14,Math.min(GRAPH_HEIGHT-14,y+Math.sin(theta)*radius)),r:6})
    })
  })
  return result
}
